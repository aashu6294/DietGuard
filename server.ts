import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AllergenId,
  AreaContext,
  CachedRestaurantMenu,
  CityExploreResponse,
  CityRestaurantRank,
  DietaryProfile,
  DietType,
  FoodMatchRestaurant,
  FoodSearchResponse,
  GroundingLink,
  MenuScanApiResponse,
} from './src/types.ts';
import {
  buildMenuCacheId,
  evaluateTaggedMenu,
  normalizeTaggedDishes,
} from './src/lib/dietEvaluator.ts';
import {
  consumeDailyLiveSearchBudget,
  locationRateLimitMiddleware,
  menuScanRateLimitMiddleware,
  requireSecureSearchRequest,
  sanitizeDietaryProfile,
  sanitizeExternalUrl,
  sanitizeLatLng,
  sanitizeMenuScanImages,
  sanitizeSelectedBranch,
  sanitizeSingleLine,
  securityHeadersMiddleware,
} from './serverSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry {
  expiresAt: number;
  data: unknown;
}

const searchCache = new Map<string, CacheEntry>();

function getCached<T>(key: string): T | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached(key: string, data: unknown): void {
  if (searchCache.size >= 100) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  searchCache.set(key, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data,
  });
}

function buildCacheKey(mode: string, parts: unknown[]): string {
  return `${mode}:${JSON.stringify(parts)}`;
}

function normalizeServerFoodKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\b(near me|nearby|restaurants?|dishes?|food options?|options?)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  const last = words[words.length - 1];
  const keepPlural = new Set([
    'fries',
    'nachos',
    'tapas',
    'hummus',
    'couscous',
    'tiramisu',
    'asparagus',
    'chilaquiles',
    'gnocchi',
    'falafel',
    'ramen',
    'pho',
  ]);
  if (last.length >= 4 && !keepPlural.has(last)) {
    if (last.length >= 5 && last.endsWith('ies')) {
      words[words.length - 1] = `${last.slice(0, -3)}y`;
    } else if (
      last.length >= 5 &&
      (last.endsWith('ches') ||
        last.endsWith('shes') ||
        last.endsWith('xes') ||
        last.endsWith('zes'))
    ) {
      words[words.length - 1] = last.slice(0, -2);
    } else if (
      last.endsWith('s') &&
      !last.endsWith('ss') &&
      !last.endsWith('us') &&
      !last.endsWith('is') &&
      !last.endsWith('as')
    ) {
      words[words.length - 1] = last.slice(0, -1);
    }
  }
  return words.join(' ');
}

function normalizeServerCityKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(
      /(?:,\s*|\s+)(?:usa|u\.s\.a\.|us|u\.s\.|united states|canada|uk|u\.k\.|united kingdom|india)$/i,
      '',
    )
    .replace(/[.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeServerCuisineKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(restaurants?|cuisine|food)\b/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractApiErrorInfo(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? 'Unexpected server error.');
  const statusProp = (error as { status?: number })?.status;

  let code = typeof statusProp === 'number' ? statusProp : 500;
  let parsedMessage = raw;

  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed.error?.code) code = parsed.error.code;
      if (parsed.error?.message) parsedMessage = parsed.error.message;
    } catch {
      // Keep raw string if not valid JSON
    }
  }

  if (code === 402 || raw.includes('prepayment credits are depleted')) {
    return {
      status: 402,
      message:
        'Your Gemini API prepayment credits are depleted (402). Prepayment credits do not auto-replenish—add credits or manage billing at https://ai.studio/projects.',
    };
  }

  if (code === 429 || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Gemini API quota or rate limit reached (429). Please wait a few seconds and try again, or manage your API billing at https://ai.studio/projects.',
    };
  }

  if (code === 403 || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message:
        'Gemini API permission denied (403). Please verify your API key in Settings > Secrets.',
    };
  }

  if (code === 400 && raw.includes('API_KEY_INVALID')) {
    return {
      status: 400,
      message:
        'Gemini API key appears invalid. Please update your key in Settings > Secrets.',
    };
  }

  const safeStatus = code >= 400 && code < 600 ? code : 500;
  return {
    status: safeStatus,
    message:
      safeStatus >= 500
        ? 'Unable to complete the search right now. Please try again in a moment.'
        : parsedMessage,
  };
}

function isQuotaOrTransientError(error: unknown): boolean {
  const info = extractApiErrorInfo(error);
  return info.status === 429 || info.status === 503 || info.status === 500;
}

async function callMapsGroundingSafe(
  ai: GoogleGenAI,
  prompt: string,
  toolConfig?: ReturnType<typeof buildRetrievalConfig>,
): Promise<{ text: string; links: GroundingLink[]; hitQuota: boolean }> {
  try {
    const resp = await ai.models.generateContent({
      model: PRIMARY_MODEL,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ googleMaps: {} }],
        ...(toolConfig ? { toolConfig } : {}),
      },
    });
    return {
      text: resp.text || '',
      links: extractGroundingLinks(resp),
      hitQuota: false,
    };
  } catch (err) {
    const info = extractApiErrorInfo(err);
    if (info.status === 402) {
      throw err;
    }
    return { text: '', links: [], hitQuota: info.status === 429 };
  }
}

async function callSearchGroundingWithRetry(
  ai: GoogleGenAI,
  prompt: string,
  skipPrimaryIfQuotaHit = false,
  thinkingLevel: ThinkingLevel = ThinkingLevel.LOW,
) {
  let lastError: unknown;

  if (!skipPrimaryIfQuotaHit) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel },
            tools: [{ googleSearch: {} }],
          },
        });
      } catch (err) {
        lastError = err;
        const info = extractApiErrorInfo(err);
        // Only retry transient 5xx on primary; on 429 fall back immediately to save quota
        if (attempt === 0 && (info.status === 500 || info.status === 503)) {
          await sleep(1200);
          continue;
        }
        break;
      }
    }
  }

  // Try separate quota bucket on lite model with googleSearch when primary hits 429
  if (skipPrimaryIfQuotaHit || extractApiErrorInfo(lastError).status === 429) {
    try {
      return await ai.models.generateContent({
        model: FALLBACK_MODEL,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });
    } catch (fallbackErr) {
      const fallbackInfo = extractApiErrorInfo(fallbackErr);
      if (fallbackInfo.status === 400 && lastError) {
        throw lastError;
      }
      throw fallbackErr;
    }
  }

  throw lastError;
}

async function* callSearchGroundingStreamWithRetry(
  ai: GoogleGenAI,
  prompt: string,
  thinkingLevel: ThinkingLevel = ThinkingLevel.LOW,
): AsyncGenerator<{ deltaText: string; chunk: unknown }> {
  let lastError: unknown;
  let yieldedAny = false;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const stream = await ai.models.generateContentStream({
        model: PRIMARY_MODEL,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel },
          tools: [{ googleSearch: {} }],
        },
      });
      for await (const chunk of stream) {
        yieldedAny = true;
        yield { deltaText: chunk.text || '', chunk };
      }
      return;
    } catch (err) {
      lastError = err;
      if (yieldedAny) {
        throw err;
      }
      const info = extractApiErrorInfo(err);
      if (attempt === 0 && (info.status === 500 || info.status === 503)) {
        await sleep(1200);
        continue;
      }
      break;
    }
  }

  if (!yieldedAny && extractApiErrorInfo(lastError).status === 429) {
    try {
      const fallbackStream = await ai.models.generateContentStream({
        model: FALLBACK_MODEL,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });
      for await (const chunk of fallbackStream) {
        yield { deltaText: chunk.text || '', chunk };
      }
      return;
    } catch (fallbackErr) {
      const fallbackInfo = extractApiErrorInfo(fallbackErr);
      if (fallbackInfo.status === 400 && lastError) {
        throw lastError;
      }
      throw fallbackErr;
    }
  }

  throw lastError;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}



function buildStrictDietaryPolicy(profile: DietaryProfile & { diet: DietType }): string {
  const dietRules: Record<DietType, string> = {
    'lacto-ovo-vegetarian': `DIET: LACTO-OVO VEGETARIAN (DAIRY & EGGS ALLOWED)
- Dairy IS allowed (milk, butter, ghee, paneer, cream, yogurt, microbial-rennet cheeses) UNLESS Dairy-Free is enabled below.
- Eggs ARE allowed (whole eggs, mayonnaise, aioli, egg wash on breads/pastries, fresh egg pasta, tiramisu, custards) UNLESS a custom egg exclusion is added below.
- STRICTLY BLOCK: meat, poultry, fish, seafood, shellfish, fish sauce, oyster sauce, shrimp paste, lard, tallow, suet, gelatin, animal broths/stocks (chicken, beef, pork, dashi/bonito), and animal-rennet cheeses (traditional Parmigiano-Reggiano, Grana Padano, Pecorino Romano, Gorgonzola, Gruyere unless verified vegetarian microbial rennet; if cheese type is uncertain or optional, flag as Order with Tweaks / omit Parmesan).`,
    'lacto-vegetarian': `DIET: LACTO-VEGETARIAN
- Dairy IS allowed (milk, butter, ghee, paneer, cream, yogurt, microbial-rennet cheeses) UNLESS Dairy-Free is enabled below.
- STRICTLY BLOCK: meat, poultry, fish, seafood, shellfish, fish sauce, oyster sauce, shrimp paste, eggs (including mayonnaise, aioli, egg wash on breads/pastries, fresh egg pasta, tiramisu), lard, tallow, suet, gelatin, animal broths/stocks (chicken, beef, pork, dashi/bonito), and animal-rennet cheeses (traditional Parmigiano-Reggiano, Grana Padano, Pecorino Romano, Gorgonzola, Gruyere unless verified vegetarian microbial rennet; if cheese type is uncertain or optional, flag as Order with Tweaks / omit Parmesan).`,
    swaminarayan: `DIET: SWAMINARAYAN (STRICT NO ONION, NO GARLIC, NO ALCOHOL)
- Enforce ALL Lacto-Vegetarian blocks above PLUS:
- STRICTLY BLOCK: onion, red/yellow/white onion, garlic, shallots, leeks, scallions/green onions, chives, garlic butter, garlic bread, onion/garlic powders, granules, pastes, premade sauces/curries/marinara containing onion or garlic.
- STRICTLY BLOCK: alcohol, wine, beer, cooking wine, sake, mirin, Marsala, wine vinegar, balsamic vinegar if alcohol-fermented concerns apply (flag vinegar/wine reductions clearly).
- ALLOWED: Potatoes, sweet potatoes, carrots, beets, ginger, and turmeric are ALLOWED in Swaminarayan diet (unless blocked by an allergen).`,
    jain: `DIET: JAIN (STRICT NO ALLIUMS, NO ROOT VEGETABLES, NO HONEY/FIGS)
- Enforce ALL Swaminarayan and Lacto-Vegetarian blocks above PLUS:
- STRICTLY BLOCK ALL ROOT & UNDERGROUND VEGETABLES: potato, sweet potato, yam, carrot, radish, beet, turnip, ginger (fresh or powdered ginger root, ginger-garlic paste), turmeric root (avoid dishes heavy in root turmeric if fresh root; flag yellow curries to verify or stick to plain/jain prep), arrowroot, tapioca/cassava, and potato starch/modified potato starch.
- STRICTLY BLOCK: honey, honeycomb, and figs.
- Note: Standard restaurant tomato sauces, curries, chutneys, and samosas almost always contain onion, garlic, ginger, or potato—never mark them safe as-is unless explicitly Jain/no-root/no-allium.`,
  };

  const allergenLabels: Record<AllergenId, string> = {
    peanuts: 'Peanuts (peanuts, peanut oil if unrefined, satay sauce, mole, crushed peanut garnish)',
    'tree-nuts': 'Tree Nuts (almonds, cashews, walnuts, pine nuts in pesto, pistachios, hazelnuts, pecans, cashew cream/korma gravies)',
    soy: 'Soy (soy sauce, tamari, tofu, edamame, miso, tempeh, textured vegetable protein, soybean oil/lecithin risks)',
    'wheat-gluten': 'Wheat / Gluten (wheat flour, naan, roti, regular pasta, pizza dough, soy sauce, seitan, breading/tempura)',
    sesame: 'Sesame (tahini, sesame oil, sesame seeds, hummus with tahini, hamburger buns with sesame)',
  };

  const activeAllergens = profile.allergens.map((id) => `- ${allergenLabels[id]}`);
  if (profile.dairyFree) {
    activeAllergens.push('- DAIRY-FREE OVERRIDE ACTIVE: Strictly block ALL dairy including milk, butter, ghee, paneer, cheese, cream, yogurt, buttermilk, lassi, whey, casein, and milk solids.');
  }
  for (const custom of profile.customAllergens) {
    if (custom.trim()) {
      activeAllergens.push(`- CUSTOM ALLERGEN: ${custom.trim()} (block or require explicit omission)`);
    }
  }

  return `${dietRules[profile.diet]}

ACTIVE ALLERGEN & INTOLERANCE BLOCKS:
${activeAllergens.length > 0 ? activeAllergens.join('\n') : '- None selected beyond the core diet above.'}

EVALUATION RIGOR:
- Never guess or falsely mark a dish "Safe" if restaurant recipes normally include blocked ingredients (e.g., standard Indian curries almost always have onion/garlic/ginger base unless it is a Swaminarayan/Jain kitchen or cooked fresh without base gravy; standard basil pesto uses pine nuts + Parmigiano-Reggiano with animal rennet + garlic; standard Pad Thai uses fish sauce + dried shrimp + egg—egg is allowed ONLY under Lacto-Ovo Vegetarian, whereas fish sauce and dried shrimp are always blocked).
- DEDICATED JAIN / SWAMINARAYAN / VEGAN PREP KITCHENS: Some Indian & Gujarati kitchens (for example, Honest Indian Vegetarian, Jay Bhavani, Shayona/BAPS, and kitchens with explicit Jain/Swaminarayan menus or online ordering modifiers) maintain dedicated no-allium/no-root bases—and ordering portals like WithBites, Toast, Clover, DoorDash, or UberEats often hide "Preparation: Swaminarayan / Jain / Vegan" checkboxes inside each dish's click popup rather than on the main menu list. Check menus, ordering options, and reviews for these kitchen-wide or dish-level prep options! When a restaurant genuinely supports Jain or Swaminarayan preparation for a dish, classify it as "modifiable" (or "safe" if listed as a dedicated Jain/Swaminarayan menu item) and instruct the diner to select "Jain" / "Swaminarayan" in the dish's Preparation option or ask their server. Keep items with no Jain equivalent (such as standard French fries for Jain) blocked.
- If a dish CAN be made safe by clear kitchen modifications (e.g. "Request no garlic, omit pine nuts, substitute vegan cheese or no Parmesan"), classify it as "modifiable" / "Order with Tweaks" and write exact, actionable modification instructions.
- If a dish's core base cannot practically be altered (e.g. pre-simmered onion-garlic makhani gravy at a standard restaurant without Jain/Swaminarayan prep, potato samosa for Jain, bone broth ramen), classify it as "avoid" / "Do Not Order" (and omit from safe recommendations in Food Item search unless modifiable).`;
}

function extractGroundingLinks(response: unknown): GroundingLink[] {
  const links: GroundingLink[] = [];
  const seen = new Set<string>();

  const candidate = (response as { candidates?: Array<{ groundingMetadata?: { groundingChunks?: Array<Record<string, unknown>> } }> })
    ?.candidates?.[0];
  const chunks = candidate?.groundingMetadata?.groundingChunks;

  if (!Array.isArray(chunks)) {
    return links;
  }

  for (const chunk of chunks) {
    const maps = chunk.maps as
      | {
          uri?: string;
          title?: string;
          placeAnswerSources?: {
            reviewSnippets?: Array<{ content?: string; text?: string }>;
          };
        }
      | undefined;

    const safeMapUri = sanitizeExternalUrl(maps?.uri);
    if (safeMapUri && !seen.has(safeMapUri)) {
      seen.add(safeMapUri);
      const snippet =
        maps?.placeAnswerSources?.reviewSnippets
          ?.map((s) => s.content || s.text || '')
          .filter(Boolean)
          .slice(0, 1)
          .join(' ') || undefined;
      links.push({
        title: maps?.title || 'Google Maps Place',
        uri: safeMapUri,
        source: 'maps',
        snippet,
      });
    }

    const web = chunk.web as { uri?: string; title?: string } | undefined;
    const safeWebUri = sanitizeExternalUrl(web?.uri);
    if (safeWebUri && !seen.has(safeWebUri)) {
      seen.add(safeWebUri);
      links.push({
        title: web?.title || safeWebUri,
        uri: safeWebUri,
        source: 'web',
      });
    }
  }

  return links;
}

function parseJsonFromText<T>(text: string | undefined): T | null {
  if (!text) return null;
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
  } catch {
    return null;
  }
}

function mergeGroundingLinks(
  target: GroundingLink[],
  seenUris: Set<string>,
  incoming: GroundingLink[],
): void {
  for (const link of incoming) {
    if (link.uri && !seenUris.has(link.uri)) {
      seenUris.add(link.uri);
      target.push(link);
    }
  }
}

function wantsSseStream(req: express.Request, body: Record<string, unknown>): boolean {
  if (body.stream === true) return true;
  const accept = String(req.headers.accept || '');
  return accept.includes('text/event-stream');
}

function startSseStream(res: express.Response): void {
  if (res.headersSent) return;
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
}

function sendSseEvent(res: express.Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function findRootKeyValueStart(text: string, targetKey: string): number {
  const rootStart = text.indexOf('{');
  if (rootStart === -1) return -1;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let stringStart = -1;
  let pendingKey: string | null = null;

  for (let i = rootStart; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        if (depth === 1 && pendingKey === null) {
          try {
            pendingKey = JSON.parse(text.slice(stringStart, i + 1)) as string;
          } catch {
            pendingKey = null;
          }
        }
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      stringStart = i;
      continue;
    }

    if (ch === '{') {
      depth += 1;
      pendingKey = null;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      pendingKey = null;
      if (depth <= 0) break;
      continue;
    }

    if (depth === 1 && pendingKey !== null) {
      if (ch === ':') {
        if (pendingKey === targetKey) {
          let j = i + 1;
          while (j < text.length && /\s/.test(text[j])) j += 1;
          return j < text.length ? j : -1;
        }
        pendingKey = null;
      } else if (!/\s/.test(ch)) {
        pendingKey = null;
      }
    }
  }

  return -1;
}

class IncrementalJsonSearchReader<TItem, TMeta = string> {
  private readonly arrayKey: string;
  private readonly metaKey: string;
  private readonly metaKind: 'string' | 'object';
  private metaEmitted = false;
  private arrayCursor = -1;
  private arrayEnded = false;

  constructor(arrayKey: string, metaKey: string, metaKind: 'string' | 'object') {
    this.arrayKey = arrayKey;
    this.metaKey = metaKey;
    this.metaKind = metaKind;
  }

  feed(fullText: string): { meta?: TMeta; items: TItem[] } {
    let meta: TMeta | undefined;

    if (!this.metaEmitted) {
      const valIdx = findRootKeyValueStart(fullText, this.metaKey);
      if (valIdx !== -1) {
        if (this.metaKind === 'string' && fullText[valIdx] === '"') {
          let escaped = false;
          for (let i = valIdx + 1; i < fullText.length; i += 1) {
            const ch = fullText[i];
            if (escaped) {
              escaped = false;
              continue;
            }
            if (ch === '\\') {
              escaped = true;
              continue;
            }
            if (ch === '"') {
              try {
                meta = JSON.parse(fullText.slice(valIdx, i + 1)) as TMeta;
                this.metaEmitted = true;
              } catch {
                // Wait for complete valid JSON
              }
              break;
            }
          }
        } else if (this.metaKind === 'object' && fullText[valIdx] === '{') {
          let depth = 0;
          let inString = false;
          let escaped = false;
          for (let i = valIdx; i < fullText.length; i += 1) {
            const ch = fullText[i];
            if (inString) {
              if (escaped) {
                escaped = false;
                continue;
              }
              if (ch === '\\') {
                escaped = true;
                continue;
              }
              if (ch === '"') inString = false;
              continue;
            }
            if (ch === '"') {
              inString = true;
              continue;
            }
            if (ch === '{') depth += 1;
            else if (ch === '}') {
              depth -= 1;
              if (depth === 0) {
                try {
                  meta = JSON.parse(fullText.slice(valIdx, i + 1)) as TMeta;
                  this.metaEmitted = true;
                } catch {
                  // Ignore malformed partial object
                }
                break;
              }
            }
          }
        }
      }
    }

    const items: TItem[] = [];
    if (this.arrayEnded) {
      return { ...(meta !== undefined ? { meta } : {}), items };
    }

    if (this.arrayCursor === -1) {
      const arrValIdx = findRootKeyValueStart(fullText, this.arrayKey);
      if (arrValIdx !== -1 && fullText[arrValIdx] === '[') {
        this.arrayCursor = arrValIdx + 1;
      }
    }

    if (this.arrayCursor !== -1) {
      while (this.arrayCursor < fullText.length) {
        const ch = fullText[this.arrayCursor];
        if (/\s|,/.test(ch)) {
          this.arrayCursor += 1;
          continue;
        }
        if (ch === ']') {
          this.arrayEnded = true;
          this.arrayCursor += 1;
          break;
        }
        if (ch !== '{') {
          break;
        }

        let depth = 0;
        let inString = false;
        let escaped = false;
        let closedAt = -1;

        for (let i = this.arrayCursor; i < fullText.length; i += 1) {
          const c = fullText[i];
          if (inString) {
            if (escaped) {
              escaped = false;
              continue;
            }
            if (c === '\\') {
              escaped = true;
              continue;
            }
            if (c === '"') inString = false;
            continue;
          }
          if (c === '"') {
            inString = true;
            continue;
          }
          if (c === '{') depth += 1;
          else if (c === '}') {
            depth -= 1;
            if (depth === 0) {
              closedAt = i;
              break;
            }
          }
        }

        if (closedAt === -1) {
          break;
        }

        try {
          const parsedItem = JSON.parse(
            fullText.slice(this.arrayCursor, closedAt + 1),
          ) as TItem;
          items.push(parsedItem);
        } catch {
          // Skip malformed element
        }
        this.arrayCursor = closedAt + 1;
      }
    }

    return { ...(meta !== undefined ? { meta } : {}), items };
  }
}

async function normalizeWithSchema<T>(
  ai: GoogleGenAI,
  rawAnalysisText: string,
  schema: Record<string, unknown>,
  instruction: string,
): Promise<T> {
  // Use fast zero-thinking Flash-Lite first for pure JSON formatting (zero dietary reasoning trade-off)
  try {
    const liteFormatted = await ai.models.generateContent({
      model: FALLBACK_MODEL,
      contents: `${instruction}\n\nSOURCE DATA:\n${rawAnalysisText}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    });
    const liteParsed = parseJsonFromText<T>(liteFormatted.text);
    if (liteParsed) {
      return liteParsed;
    }
  } catch {
    // Fall through to primary model if Flash-Lite is unavailable
  }

  const formatted = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: `${instruction}\n\nSOURCE DATA:\n${rawAnalysisText}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
  });
  const parsed = parseJsonFromText<T>(formatted.text);
  if (!parsed) {
    throw new Error('Failed to parse structured dietary analysis from Gemini response.');
  }
  return parsed;
}

function buildRetrievalConfig(latLng?: { latitude: number; longitude: number }) {
  if (
    latLng &&
    typeof latLng.latitude === 'number' &&
    typeof latLng.longitude === 'number' &&
    !Number.isNaN(latLng.latitude) &&
    !Number.isNaN(latLng.longitude)
  ) {
    return {
      retrievalConfig: {
        latLng: {
          latitude: latLng.latitude,
          longitude: latLng.longitude,
        },
      },
    };
  }
  return undefined;
}

function sanitizeId(str: string, idx: number): string {
  return `${str.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${idx}`;
}

function sanitizeGoogleRating(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 1 || num > 5) return undefined;
  return Math.round(num * 10) / 10;
}

function sanitizeGoogleReviewCount(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  if (typeof val === 'number') {
    const num = Math.round(val);
    return Number.isFinite(num) && num >= 1 && num <= 1_000_000 ? num : undefined;
  }
  const raw = String(val).trim().toLowerCase().replace(/,/g, '').replace(/\+$/, '');
  const compactMatch = raw.match(/^(\d+(?:\.\d+)?)\s*([km])$/i);
  if (compactMatch) {
    const multiplier = compactMatch[2].toLowerCase() === 'm' ? 1_000_000 : 1_000;
    const scaled = Math.round(Number(compactMatch[1]) * multiplier);
    return Number.isFinite(scaled) && scaled >= 1 && scaled <= 1_000_000 ? scaled : undefined;
  }
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num < 1 || num > 1_000_000) return undefined;
  return num;
}

const NAME_STOPWORDS = new Set(['the', 'and', 'restaurant', 'kitchen', 'cafe', 'bistro', 'bar', 'grill']);

function normalizePlaceNameForMatch(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getPlaceNameNeedles(restaurantName: string): string[] {
  const normalized = normalizePlaceNameForMatch(restaurantName);
  if (!normalized) return [];

  const needles = new Set<string>();
  needles.add(normalized);
  if (normalized.length > 14) {
    needles.add(normalized.slice(0, 14).trim());
  }

  const words = normalized.split(' ').filter(Boolean);
  const meaningful = words.filter((w) => !NAME_STOPWORDS.has(w));
  if (meaningful.length >= 2) {
    needles.add(meaningful.slice(0, 3).join(' '));
    needles.add(meaningful.slice(0, 2).join(' '));
  } else if (meaningful.length === 1 && meaningful[0].length >= 4) {
    needles.add(meaningful[0]);
  }

  return Array.from(needles).filter((n) => n.length >= 3);
}

function findMatchingMapsLink(
  mapsLinks: GroundingLink[],
  restaurantName: string,
): GroundingLink | undefined {
  const needles = getPlaceNameNeedles(restaurantName);
  if (needles.length === 0) return undefined;

  for (const link of mapsLinks) {
    const normalizedTitle = normalizePlaceNameForMatch(link.title || '');
    if (!normalizedTitle) continue;
    if (needles.some((needle) => normalizedTitle.includes(needle))) {
      return link;
    }
  }
  return undefined;
}

function parseRatingAndCountFromSnippet(snippet: string): {
  googleRating?: number;
  googleReviewCount?: number;
} {
  const ratingMatch =
    snippet.match(/\b([1-4](?:\.\d)?|5(?:\.0)?)\s*(?:★|⭐|stars?|\/\s*5(?:\.0)?|out\s+of\s+5(?:\.0)?)/i) ||
    snippet.match(/(?:rated|rating)[:\s]+([1-4](?:\.\d)?|5(?:\.0)?)\b/i) ||
    snippet.match(/\b([1-4]\.\d)\s*\(\s*[\d,.]+\s*[kKmM]?\s*(?:google\s*)?(?:reviews?|ratings?)?\s*\)/i);

  const countMatch =
    snippet.match(/\(\s*([\d,]+(?:\.\d+)?\s*[kKmM]?)\s*(?:google\s*)?(?:reviews?|ratings?)?\s*\)/i) ||
    snippet.match(/\b([\d,]+(?:\.\d+)?\s*[kKmM]?)\+?\s*(?:google\s*)?(?:reviews?|ratings?)\b/i);

  const googleRating = ratingMatch ? sanitizeGoogleRating(ratingMatch[1]) : undefined;
  const googleReviewCount = countMatch ? sanitizeGoogleReviewCount(countMatch[1]) : undefined;
  return { googleRating, googleReviewCount };
}

function extractGoogleRatingFromMapsText(
  mapsText: string,
  restaurantName: string,
): { googleRating?: number; googleReviewCount?: number } {
  if (!mapsText || !restaurantName) return {};
  const needles = getPlaceNameNeedles(restaurantName);
  if (needles.length === 0) return {};

  const lines = mapsText.split(/\r?\n+/);
  for (const line of lines) {
    const normLine = normalizePlaceNameForMatch(line);
    if (!normLine) continue;
    if (needles.some((needle) => normLine.includes(needle))) {
      const parsed = parseRatingAndCountFromSnippet(line);
      if (parsed.googleRating !== undefined || parsed.googleReviewCount !== undefined) {
        return parsed;
      }
    }
  }

  const normalizedFull = normalizePlaceNameForMatch(mapsText);
  for (const needle of needles) {
    const normIdx = normalizedFull.indexOf(needle);
    if (normIdx === -1) continue;
    // Map normalized match back proportionally to raw text window
    const approxRatio = normalizedFull.length > 0 ? normIdx / normalizedFull.length : 0;
    const rawCenter = Math.floor(approxRatio * mapsText.length);
    const start = Math.max(0, rawCenter - 80);
    const end = Math.min(mapsText.length, rawCenter + 380);
    const parsed = parseRatingAndCountFromSnippet(mapsText.slice(start, end));
    if (parsed.googleRating !== undefined || parsed.googleReviewCount !== undefined) {
      return parsed;
    }
  }

  return {};
}

function extractClientIp(req: express.Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const candidate = (raw?.split(',')[0] || req.ip || '').trim().replace(/^::ffff:/, '');
  if (
    !candidate ||
    candidate === '127.0.0.1' ||
    candidate === '::1' ||
    candidate.startsWith('10.') ||
    candidate.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  const standardJsonParser = express.json({ limit: '64kb' });
  const menuScanJsonParser = express.json({ limit: '6mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/search/menu-scan') {
      menuScanJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });

  // Silent approximate area detection (no browser permission prompt)
  app.get('/api/location/approx', locationRateLimitMiddleware, async (req, res) => {
    try {
      const appEngineCity = String(req.headers['x-appengine-city'] || '').trim();
      const appEngineRegion = String(req.headers['x-appengine-region'] || '').trim();
      const appEngineLatLng = String(req.headers['x-appengine-citylatlong'] || '').trim();

      if (appEngineCity && appEngineLatLng.includes(',')) {
        const [latStr, lngStr] = appEngineLatLng.split(',');
        const lat = Number(latStr);
        const lng = Number(lngStr);
        if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
          const label = [appEngineCity, appEngineRegion].filter(Boolean).join(', ');
          const result: AreaContext = {
            label,
            latLng: { latitude: lat, longitude: lng },
            source: 'auto',
          };
          res.json(result);
          return;
        }
      }

      const clientIp = extractClientIp(req);
      const endpoint = clientIp
        ? `https://ipwho.is/${encodeURIComponent(clientIp)}`
        : 'https://ipwho.is/';

      const geoRes = await fetch(endpoint, {
        signal: AbortSignal.timeout(2500),
      });

      if (geoRes.ok) {
        const data = (await geoRes.json()) as {
          success?: boolean;
          city?: string;
          region_code?: string;
          region?: string;
          country_code?: string;
          latitude?: number;
          longitude?: number;
        };

        if (data.success !== false && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
          const regionLabel = data.region_code || data.region || data.country_code || '';
          const label = [data.city, regionLabel].filter(Boolean).join(', ') || 'Current Area';
          const result: AreaContext = {
            label,
            latLng: { latitude: data.latitude, longitude: data.longitude },
            source: 'auto',
          };
          res.json(result);
          return;
        }
      }
    } catch {
      // Fall back quietly so approximate detection never breaks the UI
    }

    const fallback: AreaContext = {
      label: 'Nearest Area',
      source: 'fallback',
    };
    res.json(fallback);
  });

  // Reverse-geocode GPS coordinates to a clean City, State label
  app.get('/api/location/reverse', locationRateLimitMiddleware, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
      return;
    }

    try {
      const geoRes = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(String(lat))}&longitude=${encodeURIComponent(String(lng))}&localityLanguage=en`,
        { signal: AbortSignal.timeout(3000) },
      );
      if (geoRes.ok) {
        const data = (await geoRes.json()) as {
          city?: string;
          locality?: string;
          principalSubdivisionCode?: string;
          principalSubdivision?: string;
          countryCode?: string;
        };
        const cityName = (data.city || data.locality || '').trim();
        const rawSubCode = (data.principalSubdivisionCode || '').trim();
        const regionShort = rawSubCode.includes('-')
          ? rawSubCode.split('-').pop() || ''
          : rawSubCode || (data.principalSubdivision || '').trim();
        const label = [cityName, regionShort].filter(Boolean).join(', ');
        if (label) {
          res.json({ label });
          return;
        }
      }
    } catch {
      // Quiet fallback if reverse lookup times out
    }

    res.json({ label: '' });
  });

  // Tab 1: Search by Food Item
  app.post('/api/search/food', requireSecureSearchRequest, async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const streamRequested = wantsSseStream(req, body);
    let streamStarted = false;
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const foodItem = sanitizeSingleLine(body.foodItem, 100);
      const city = sanitizeSingleLine(body.city, 100);
      const latLng = sanitizeLatLng(body.latLng);
      const validatedProfile = sanitizeDietaryProfile(body.profile);

      if (!foodItem || !city) {
        res.status(400).json({ error: 'Please provide both a food item and a city or zip code.' });
        return;
      }
      if (!validatedProfile) {
        res.status(400).json({ error: 'Please select a diet profile before searching.' });
        return;
      }

      const forceRefresh = Boolean(body.forceRefresh);
      const cacheKey = buildCacheKey('food-v2', [
        normalizeServerFoodKey(foodItem) || foodItem.toLowerCase(),
        normalizeServerCityKey(city) || city.toLowerCase(),
        validatedProfile,
      ]);
      if (!forceRefresh) {
        const cached = getCached<FoodSearchResponse>(cacheKey);
        if (cached) {
          if (streamRequested) {
            startSseStream(res);
            sendSseEvent(res, 'done', { payload: cached });
            res.end();
          } else {
            res.json(cached);
          }
          return;
        }
      }

      const budget = consumeDailyLiveSearchBudget();
      if (!budget.allowed) {
        res.setHeader('Retry-After', String(budget.retryAfterSec));
        res.status(429).json({
          error: 'DietGuard has reached its daily live search capacity. Please try again later.',
        });
        return;
      }

      const ai = getAiClient();
      const policy = buildStrictDietaryPolicy(validatedProfile);
      const toolConfig = buildRetrievalConfig(latLng);

      // Run Google Maps place lookup and Google Search dietary audit in parallel
      const mapsPrompt = `Find 5 to 6 real, currently operating restaurants in or near "${city}" that serve "${foodItem}" or closely related dishes that could fit or be adapted for this diner's cuisine style. Output one line per restaurant formatted cleanly as: Exact Name — Address — Cuisine — X.X/5 (N reviews) whenever Google Maps shows a star rating and review count.`;
      const searchPrompt = `You are a culinary dietary safety specialist. Using Google Search, find 5 to 6 real, currently operating restaurants in or near "${city}" and inspect their actual menus/ingredients for "${foodItem}" (or a direct menu equivalent):

SOURCE & COPYRIGHT RULE:
- Prioritize each restaurant's official website and official allergen/nutrition guide first; use public menu directories only as a fallback when no official website menu is published.
- Write concise, original factual descriptions focusing on ingredients and preparation rather than copying third-party menu copy verbatim.
- For "googleRating" and "googleReviewCount": include them whenever Google Search results show a verified Google rating (1.0–5.0) and Google review count integer (for example, 4.6 and 1240); set to null only if not shown in Google search results. Never guess or fabricate ratings.

STRICT DIETARY & ALLERGEN RULES TO ENFORCE:
${policy}

TASK:
Evaluate which real restaurants in "${city}" serve "${foodItem}" (or a direct menu equivalent) that is either:
- "safe": safe as normally prepared on their menu under ALL active rules above, OR
- "modifiable": can be made safe with explicit, realistic kitchen modifications (list the exact required modifications clearly, e.g. "Ask for no garlic, omit pine nuts, request without Parmesan or verify vegetarian rennet").
Do NOT include dishes that cannot be adapted safely.

Return ONLY a single valid JSON object (inside a \`\`\`json code block) matching this exact structure:
{
  "summary": "2-sentence overview of safe vs modifiable availability for ${foodItem} in ${city} under ${validatedProfile.diet}.",
  "restaurants": [
    {
      "restaurantName": "Exact real restaurant name",
      "address": "Full street address",
      "cuisine": "Cuisine type",
      "areaOrDistance": "Neighborhood or area in ${city}",
      "dishName": "Actual menu dish name",
      "dishDescription": "Brief, original factual ingredient summary of the dish",
      "safetyStatus": "safe" or "modifiable",
      "verdictSummary": "Why it passes or what ingredient needs attention",
      "requiredModifications": "Exact kitchen modifications needed (empty string if safe as-is)",
      "crossContactNote": "Specific shared prep/fryer/cheese rennet or sauce cross-contact note to verify with server",
      "googleRating": 4.6,
      "googleReviewCount": 1240
    }
  ]
}`;

      type RawFoodRestaurant = {
        restaurantName: string;
        address: string;
        cuisine: string;
        areaOrDistance: string;
        dishName: string;
        dishDescription: string;
        safetyStatus: 'safe' | 'modifiable';
        verdictSummary: string;
        requiredModifications: string;
        crossContactNote: string;
        googleRating?: number | null;
        googleReviewCount?: number | null;
      };

      const mapRawFoodRestaurant = (
        r: RawFoodRestaurant,
        idx: number,
        mapsText: string,
        mapsLinks: GroundingLink[],
      ): FoodMatchRestaurant => {
        const matchingMap = findMatchingMapsLink(mapsLinks, r.restaurantName || '');
        const mapsFallback = extractGoogleRatingFromMapsText(mapsText, r.restaurantName || '');
        const googleRating = sanitizeGoogleRating(r.googleRating) ?? mapsFallback.googleRating;
        const googleReviewCount =
          sanitizeGoogleReviewCount(r.googleReviewCount) ?? mapsFallback.googleReviewCount;

        return {
          id: sanitizeId(`${r.restaurantName || 'restaurant'}-${r.dishName || 'dish'}`, idx),
          restaurantName: r.restaurantName || 'Restaurant',
          address: r.address || '',
          cuisine: r.cuisine || 'Restaurant',
          areaOrDistance: r.areaOrDistance || city,
          dishName: r.dishName || foodItem,
          dishDescription: r.dishDescription || '',
          safetyStatus: r.safetyStatus === 'safe' ? 'safe' : 'modifiable',
          verdictSummary: r.verdictSummary || '',
          requiredModifications: r.requiredModifications || '',
          crossContactNote:
            r.crossContactNote || 'Confirm shared prep surfaces and utensils with your server.',
          mapsUrl: sanitizeExternalUrl(matchingMap?.uri),
          ...(googleRating !== undefined ? { googleRating } : {}),
          ...(googleReviewCount !== undefined ? { googleReviewCount } : {}),
        };
      };

      if (streamRequested) {
        startSseStream(res);
        streamStarted = true;
        sendSseEvent(res, 'status', { phase: 'searching' });

        let latestMaps: { text: string; links: GroundingLink[]; hitQuota: boolean } = {
          text: '',
          links: [],
          hitQuota: false,
        };
        const mapsPromise = callMapsGroundingSafe(ai, mapsPrompt, toolConfig).then((m) => {
          latestMaps = m;
          return m;
        });

        let accumulatedText = '';
        const searchLinks: GroundingLink[] = [];
        const seenSearchUris = new Set<string>();
        const reader = new IncrementalJsonSearchReader<RawFoodRestaurant, string>(
          'restaurants',
          'summary',
          'string',
        );
        let streamedIdx = 0;

        for await (const { deltaText, chunk } of callSearchGroundingStreamWithRetry(
          ai,
          searchPrompt,
          ThinkingLevel.LOW,
        )) {
          if (clientClosed) return;
          mergeGroundingLinks(searchLinks, seenSearchUris, extractGroundingLinks(chunk));
          if (!deltaText) continue;
          accumulatedText += deltaText;
          const { meta, items } = reader.feed(accumulatedText);
          if (meta) {
            sendSseEvent(res, 'meta', { summary: meta });
          }
          for (const rawItem of items) {
            if (rawItem && rawItem.restaurantName && rawItem.dishName) {
              const formatted = mapRawFoodRestaurant(
                rawItem,
                streamedIdx,
                latestMaps.text,
                latestMaps.links,
              );
              streamedIdx += 1;
              sendSseEvent(res, 'item', { restaurant: formatted });
            }
          }
        }

        const { text: mapsText, links: mapsLinks } = await mapsPromise;
        if (clientClosed) return;

        let parsed = parseJsonFromText<{
          summary: string;
          restaurants: RawFoodRestaurant[];
        }>(accumulatedText);

        const resolved =
          parsed && Array.isArray(parsed.restaurants)
            ? parsed
            : await normalizeWithSchema<{
                summary: string;
                restaurants: RawFoodRestaurant[];
              }>(
                ai,
                accumulatedText || mapsText,
                {
                  type: Type.OBJECT,
                  properties: {
                    summary: { type: Type.STRING },
                    restaurants: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          restaurantName: { type: Type.STRING },
                          address: { type: Type.STRING },
                          cuisine: { type: Type.STRING },
                          areaOrDistance: { type: Type.STRING },
                          dishName: { type: Type.STRING },
                          dishDescription: { type: Type.STRING },
                          safetyStatus: { type: Type.STRING },
                          verdictSummary: { type: Type.STRING },
                          requiredModifications: { type: Type.STRING },
                          crossContactNote: { type: Type.STRING },
                          googleRating: { type: Type.NUMBER },
                          googleReviewCount: { type: Type.INTEGER },
                        },
                      },
                    },
                  },
                },
                'Convert the dietary restaurant analysis into clean JSON.',
              );

        const payload: FoodSearchResponse = {
          mode: 'food',
          foodItem,
          city,
          summary: resolved.summary || `Verified results for ${foodItem} in ${city}.`,
          restaurants: (resolved.restaurants || []).map((r, idx) =>
            mapRawFoodRestaurant(r, idx, mapsText, mapsLinks),
          ),
          groundingLinks: [...mapsLinks, ...searchLinks],
        };

        setCached(cacheKey, payload);
        sendSseEvent(res, 'done', { payload });
        res.end();
        return;
      }

      const [{ text: mapsText, links: mapsLinks }, searchResp] = await Promise.all([
        callMapsGroundingSafe(ai, mapsPrompt, toolConfig),
        callSearchGroundingWithRetry(ai, searchPrompt, false, ThinkingLevel.LOW),
      ]);

      const searchLinks = extractGroundingLinks(searchResp);
      let parsed = parseJsonFromText<{
        summary: string;
        restaurants: RawFoodRestaurant[];
      }>(searchResp.text);

      const resolved =
        parsed && Array.isArray(parsed.restaurants)
          ? parsed
          : await normalizeWithSchema<{
              summary: string;
              restaurants: RawFoodRestaurant[];
            }>(
              ai,
              searchResp.text || mapsText,
              {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  restaurants: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        restaurantName: { type: Type.STRING },
                        address: { type: Type.STRING },
                        cuisine: { type: Type.STRING },
                        areaOrDistance: { type: Type.STRING },
                        dishName: { type: Type.STRING },
                        dishDescription: { type: Type.STRING },
                        safetyStatus: { type: Type.STRING },
                        verdictSummary: { type: Type.STRING },
                        requiredModifications: { type: Type.STRING },
                        crossContactNote: { type: Type.STRING },
                        googleRating: { type: Type.NUMBER },
                        googleReviewCount: { type: Type.INTEGER },
                      },
                    },
                  },
                },
              },
              'Convert the dietary restaurant analysis into clean JSON.',
            );

      const payload: FoodSearchResponse = {
        mode: 'food',
        foodItem,
        city,
        summary: resolved.summary || `Verified results for ${foodItem} in ${city}.`,
        restaurants: (resolved.restaurants || []).map((r, idx) =>
          mapRawFoodRestaurant(r, idx, mapsText, mapsLinks),
        ),
        groundingLinks: [...mapsLinks, ...searchLinks],
      };

      setCached(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      console.error('Error in /api/search/food:', error);
      const info = extractApiErrorInfo(error);
      if (streamStarted) {
        sendSseEvent(res, 'error', { status: info.status, error: info.message });
        res.end();
        return;
      }
      res.status(info.status).json({ error: info.message });
    }
  });

  // Tab 2: Search by Restaurant (returns diet-agnostic ingredient-tagged menu + deterministic evaluation)
  app.post('/api/search/restaurant', requireSecureSearchRequest, async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const streamRequested = wantsSseStream(req, body);
    let streamStarted = false;
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const restaurantName = sanitizeSingleLine(body.restaurantName, 140);
      const city = sanitizeSingleLine(body.city, 100);
      const latLng = sanitizeLatLng(body.latLng);
      const selectedBranch = sanitizeSelectedBranch(body.selectedBranch);
      const validatedProfile = sanitizeDietaryProfile(body.profile);
      const forceRefresh = Boolean(body.forceRefresh);

      const targetName = (selectedBranch?.name || restaurantName || '').trim();
      if (!targetName) {
        res.status(400).json({ error: 'Please provide a restaurant name.' });
        return;
      }
      if (!validatedProfile) {
        res.status(400).json({ error: 'Please select a diet profile before searching.' });
        return;
      }

      const branchCoords = selectedBranch?.latLng ?? latLng;
      const targetLocationText =
        selectedBranch?.formattedAddress ||
        city ||
        (branchCoords
          ? `near coordinates ${branchCoords.latitude.toFixed(4)}, ${branchCoords.longitude.toFixed(4)}`
          : 'nearest operating branch');

      // Diet-agnostic server RAM cache so switching diets/allergens uses 0 Gemini calls
      const rawMenuCacheKey = buildCacheKey('restaurant-tagged-v3', [
        targetName.toLowerCase(),
        normalizeServerCityKey(targetLocationText) || targetLocationText.toLowerCase(),
        selectedBranch?.placeId || '',
      ]);
      if (!forceRefresh) {
        const cachedRaw = getCached<{
          taggedMenu: CachedRestaurantMenu;
          groundingLinks: GroundingLink[];
        }>(rawMenuCacheKey);
        if (cachedRaw) {
          const evaluated = evaluateTaggedMenu(
            cachedRaw.taggedMenu,
            validatedProfile,
            cachedRaw.groundingLinks,
            'live',
          );
          if (streamRequested) {
            startSseStream(res);
            sendSseEvent(res, 'done', { payload: evaluated });
            res.end();
          } else {
            res.json(evaluated);
          }
          return;
        }
      }

      const budget = consumeDailyLiveSearchBudget();
      if (!budget.allowed) {
        res.setHeader('Retry-After', String(budget.retryAfterSec));
        res.status(429).json({
          error: 'DietGuard has reached its daily live search capacity. Please try again later.',
        });
        return;
      }

      const ai = getAiClient();
      const toolConfig = buildRetrievalConfig(branchCoords);

      // Step 1 & 2: Skip Maps lookup if branch address was already provided; otherwise run Maps + Search in parallel
      const hasVerifiedBranch = Boolean(selectedBranch?.formattedAddress);
      const knownMapsUrl = sanitizeExternalUrl(body.knownMapsUrl);
      let mapsText = '';
      let mapsLinks: GroundingLink[] = [];

      if (hasVerifiedBranch && selectedBranch) {
        mapsText = `Verified Restaurant Branch: ${targetName} at ${selectedBranch.formattedAddress}`;
        if (selectedBranch.placeId) {
          mapsLinks = [
            {
              title: `${targetName} — Google Maps`,
              uri: `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(selectedBranch.placeId)}`,
              source: 'maps',
            },
          ];
        } else if (knownMapsUrl) {
          mapsLinks = [
            {
              title: `${targetName} — Google Maps`,
              uri: knownMapsUrl,
              source: 'maps',
            },
          ];
        }
      }

      const searchPrompt = `You are a culinary ingredient & allergen menu auditor. Using Google Search, look up the real current menu, vegetarian/vegan options, official allergen/ingredient guide, and verified street address of "${targetName}" (${targetLocationText}).
Prioritize the restaurant's official website and official allergen/nutrition guide first; use public menu listings only as a fallback when no official website menu is published. Write concise, original factual ingredient summaries in "description" instead of copying third-party marketing text verbatim.

${mapsText ? `GOOGLE MAPS PLACE DETAILS:\n${mapsText}\n` : ''}
TASK:
First check whether "${targetName}" offers dedicated **Jain**, **Swaminarayan**, **No Onion-Garlic**, or **Vegan** preparation options—including options on online ordering sites (such as WithBites, Toast, Clover, DoorDash, or UberEats) where "Swaminarayan", "Jain", or "Vegan" only appear inside a dish's **Preparation** click popup (common at kitchens like Honest Indian Vegetarian, Jay Bhavani, and Gujarati/vegetarian restaurants). If the restaurant supports dedicated Jain/Swaminarayan/Vegan preparation, state that clearly in \`restaurant.overview\`!

Audit up to 24 real vegetarian, plant-forward, and customizable dishes from "${targetName}"'s actual menu—spread across ALL menu sections that have veg or modifiable options (**Appetizers, Soups, Salads, Entrees / Mains, Sides, and Desserts**) so nothing is missed, while NOT wasting slots on obvious pure-meat or seafood entrees (such as steaks, ribs, wings, or fish fillets) that cannot practically be made vegetarian. If a restaurant has fewer than 24 qualifying dishes (for example, 8 to 14), return ONLY the ones that genuinely exist—never pad the list to hit 24. Focus on:
1. Naturally meat-free, egg-free, and plant-forward **Appetizers, Small Plates, Soups, Salads, Entrees (Bowls, Pastas, Flatbreads/Pizzas, Veggie Burgers, Curries/Mains), Sides, and Desserts** (for example: crispy/tempura cauliflower like Korean Fried Cauliflower, tomato or lentil soups, salads, lettuce wraps, avocado toast, edamame, hummus, meatless pastas, etc.).
2. Customizable **entrees, bowls, salads, soups, pastas, flatbreads, and Jain/Swaminarayan-convertible Indian dishes** that become safe by omitting a meat topping, side dressing, cheese garnish, or egg—OR by selecting a restaurant's dedicated **Jain / Swaminarayan / Vegan** preparation option (for example: Bhaji Pav or Vadapav prepared Jain with raw banana/plantain instead of potato, curries made fresh in a Jain/Swaminarayan base, or a bowl/salad/pasta ordered without chicken).
3. Vegetarian-appearing **soups, salads, appetizers, and entrees** that carry hidden dietary blockers (such as chicken/beef broth in soups, fish sauce, animal-rennet Parmesan, lard, eggs, alliums, or root vegetables) so diners clearly see what to avoid.

For EACH dish, inspect its actual recipe and official allergen profile honestly:
- Do NOT confuse a **side dipping sauce or optional garnish** with the dish core! For example, if a dish like Korean Fried Cauliflower uses an egg-free rice-flour batter and soy/chili glaze, and only comes with a **side of Ranch dressing** (which contains eggs/dairy), include \`"eggs"\` and \`"dairy"\` in \`contains\` AND include \`"eggs"\` and \`"dairy"\` in \`modifiableFlags\` with tip \`"Order without the side of ranch dressing"\`.
- Do NOT ignore hidden ingredients: onion/garlic/ginger in standard curries, fish sauce/shrimp paste in Thai sauces, animal rennet in traditional Parmigiano-Reggiano/Pecorino/Romano (omit Parmesan = modifiable when it is a topping!), egg in mayonnaise/aioli/fresh egg pasta/brioche, pine nuts in pesto, cashews in korma/makhani, potato/carrot/ginger in samosas or stir-fries, or wine/mirin in sauces.
- Note shared-fryer cross-contact in \`notes\` rather than falsely flagging an egg-free batter as containing egg.

Tag EACH dish with "contains" as an array containing ONLY the applicable flag keys from these 14 options (use [] if none apply):
- meatOrPoultry: meat, poultry, lard, tallow, chicken/beef/pork stock or broth
- fishOrSeafood: fish, shellfish, shrimp paste, fish sauce, oyster sauce, bonito/dashi
- eggs: whole eggs, egg mayo/ranch, aioli, egg wash, fresh egg pasta, tiramisu, custards
- dairy: milk, butter, ghee, paneer, cream, yogurt, cheese, ranch, whey
- animalRennetOrGelatin: traditional animal-rennet cheeses (Parmigiano-Reggiano, Pecorino, Romano, Gorgonzola, Gruyere unless vegetarian rennet) or gelatin
- alliums: onion, garlic, shallots, leeks, scallions/green onions, chives, onion/garlic powder or paste
- alcoholOrWineVinegar: wine, beer, cooking wine, mirin, sake, Marsala, wine vinegar
- rootVegetables: potato, sweet potato, carrot, beet, radish, turnip, ginger (fresh/powdered), turmeric root, tapioca, potato starch
- honeyOrFigs: honey, honeycomb, figs
- peanuts: peanuts, peanut sauce, satay, peanut garnish
- treeNuts: almonds, cashews, walnuts, pine nuts, pistachios, hazelnuts, pecans, cashew gravy
- soy: soy sauce, tamari, tofu, edamame, miso, tempeh
- wheatOrGluten: wheat flour, regular pasta, pizza dough, naan, roti, soy sauce, breading/croutons
- sesame: sesame seeds, sesame oil, tahini

Also populate:
- "modifiableFlags": ONLY those flag keys listed in "contains" that the kitchen can realistically omit or substitute on order:
  * Include garnishes/dressings/toppings/fresh stir-fry aromatics/butter-to-oil swaps (e.g. holding a side ranch/aioli dressing, omitting Parmesan cheese garnish, skipping pine nuts, cooking a stir-fry without garlic/scallions, requesting oil instead of butter).
  * EXCEPTION FOR JAIN / SWAMINARAYAN / VEGAN-CAPABLE KITCHENS: If "${targetName}" is verified to offer dedicated **Jain**, **Swaminarayan**, or **Vegan** preparation options for this dish (including via an online ordering Preparation selector or in-store request—such as Jain Bhaji Pav or Jain Vadapav with raw banana), DO include \`"alliums"\` and/or \`"rootVegetables"\` (and \`"dairy"\` only if that dish genuinely supports Vegan/dairy-free prep) in \`"modifiableFlags"\` with a clear \`modificationTips\` entry telling the user to select **Jain / Swaminarayan / Vegan** under Preparation when ordering or ask their server!
  * Otherwise, at standard restaurants without dedicated Jain/Swaminarayan preparation, NEVER mark pre-simmered core ingredients (like onion/garlic/ginger in a batch curry base, potato inside a samosa, meat in a meat dish, or bone broth) as modifiable! Also keep inherently root-based items without a Jain version (e.g. French fries) non-modifiable for \`rootVegetables\`.
- "modificationTips": object mapping each flag listed in "modifiableFlags" to a short, concrete kitchen request (e.g. {"alliums": "Select 'Jain' or 'Swaminarayan' under Preparation when ordering (or ask for no onion/garlic prep)", "rootVegetables": "Select 'Jain' under Preparation (prepared without potato/root vegetables)"}).

Return ONLY a single valid JSON object (inside a \`\`\`json code block) matching this exact structure:
{
  "restaurant": {
    "name": "Official restaurant name",
    "address": "Verified street address",
    "cuisine": "Cuisine type",
    "overview": "2-sentence overview of this kitchen's vegetarian, Jain/Swaminarayan/Vegan custom-prep options (noting if Preparation choices appear when clicking a dish online), and allergen friendliness"
  },
  "dishes": [
    {
      "dishName": "Exact dish name from menu",
      "category": "Appetizer / Soup / Salad / Entree / Side / Dessert",
      "description": "Brief, original factual ingredient summary",
      "ingredients": ["key ingredient 1", "key ingredient 2"],
      "contains": ["dairy", "alliums", "wheatOrGluten"],
      "modifiableFlags": ["dairy"],
      "modificationTips": {
        "dairy": "Request prepared with olive oil instead of butter and omit cheese"
      },
      "notes": "1-sentence preparation insight (e.g. made to order vs pre-simmered sauce, Jain/Swaminarayan prep selectable on dish modal, shared fryer note)"
    }
  ]
}`;

      type RawTaggedResponse = {
        restaurant: {
          name: string;
          address: string;
          cuisine: string;
          overview: string;
        };
        dishes: unknown[];
      };

      let rawResponseText = '';
      const searchLinks: GroundingLink[] = [];
      const seenSearchUris = new Set<string>();

      if (streamRequested) {
        startSseStream(res);
        streamStarted = true;
        sendSseEvent(res, 'status', { phase: 'searching' });

        let mapsPromise: Promise<{ text: string; links: GroundingLink[]; hitQuota: boolean }> | null =
          null;
        if (!hasVerifiedBranch) {
          const mapsPrompt = `Locate the nearest operating branch of "${targetName}" ${city ? `in or near "${city}"` : branchCoords ? `nearest to coordinates (${branchCoords.latitude}, ${branchCoords.longitude})` : ''} on Google Maps. Provide its official name, full street address, cuisine style, and brief summary.`;
          mapsPromise = callMapsGroundingSafe(ai, mapsPrompt, toolConfig).then((m) => {
            mapsText = m.text;
            mapsLinks = m.links;
            return m;
          });
        }

        const reader = new IncrementalJsonSearchReader<unknown, RawTaggedResponse['restaurant']>(
          'dishes',
          'restaurant',
          'object',
        );

        for await (const { deltaText, chunk } of callSearchGroundingStreamWithRetry(
          ai,
          searchPrompt,
        )) {
          if (clientClosed) return;
          mergeGroundingLinks(searchLinks, seenSearchUris, extractGroundingLinks(chunk));
          if (!deltaText) continue;
          rawResponseText += deltaText;
          const { meta, items } = reader.feed(rawResponseText);
          if (meta) {
            sendSseEvent(res, 'meta', {
              restaurant: {
                name: (meta.name || targetName).trim(),
                address: (
                  meta.address ||
                  selectedBranch?.formattedAddress ||
                  city ||
                  'Nearest operating branch'
                ).trim(),
                cuisine: (meta.cuisine || 'Restaurant').trim(),
                overview: (
                  meta.overview ||
                  'Menu ingredients audited for dietary and allergen compatibility.'
                ).trim(),
                mapsUrl: sanitizeExternalUrl(mapsLinks[0]?.uri),
              },
            });
          }
          if (items.length > 0) {
            const normalizedBatch = normalizeTaggedDishes(items);
            if (normalizedBatch.length > 0) {
              sendSseEvent(res, 'item', { dishes: normalizedBatch });
            }
          }
        }

        if (mapsPromise) {
          await mapsPromise;
        }
        if (clientClosed) return;
      } else {
        let searchResp;
        if (hasVerifiedBranch) {
          searchResp = await callSearchGroundingWithRetry(ai, searchPrompt, false);
        } else {
          const mapsPrompt = `Locate the nearest operating branch of "${targetName}" ${city ? `in or near "${city}"` : branchCoords ? `nearest to coordinates (${branchCoords.latitude}, ${branchCoords.longitude})` : ''} on Google Maps. Provide its official name, full street address, cuisine style, and brief summary.`;
          const [mapsResult, parallelSearchResp] = await Promise.all([
            callMapsGroundingSafe(ai, mapsPrompt, toolConfig),
            callSearchGroundingWithRetry(ai, searchPrompt, false),
          ]);
          mapsText = mapsResult.text;
          mapsLinks = mapsResult.links;
          searchResp = parallelSearchResp;
        }
        rawResponseText = searchResp.text || '';
        mergeGroundingLinks(searchLinks, seenSearchUris, extractGroundingLinks(searchResp));
      }

      const parsed = parseJsonFromText<RawTaggedResponse>(rawResponseText);

      const resolved =
        parsed && parsed.restaurant && Array.isArray(parsed.dishes) && parsed.dishes.length > 0
          ? parsed
          : await normalizeWithSchema<RawTaggedResponse>(
              ai,
              rawResponseText || mapsText,
              {
                type: Type.OBJECT,
                properties: {
                  restaurant: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      address: { type: Type.STRING },
                      cuisine: { type: Type.STRING },
                      overview: { type: Type.STRING },
                    },
                  },
                  dishes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        dishName: { type: Type.STRING },
                        category: { type: Type.STRING },
                        description: { type: Type.STRING },
                        ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
                        contains: { type: Type.ARRAY, items: { type: Type.STRING } },
                        modifiableFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
                        modificationTips: { type: Type.OBJECT },
                        notes: { type: Type.STRING },
                      },
                    },
                  },
                },
              },
              'Convert the ingredient-tagged restaurant menu audit into clean JSON with a compact contains array of matching flag keys per dish.',
            );

      const resolvedName = (resolved.restaurant?.name || targetName).trim();
      const resolvedAddress = (
        resolved.restaurant?.address ||
        selectedBranch?.formattedAddress ||
        city ||
        'Nearest operating branch'
      ).trim();
      const normalizedDishes = normalizeTaggedDishes(resolved.dishes);

      const taggedMenu: CachedRestaurantMenu = {
        menuId: buildMenuCacheId(
          resolvedName,
          city || resolvedAddress,
          selectedBranch?.placeId,
        ),
        restaurantName: resolvedName,
        address: resolvedAddress,
        cuisine: (resolved.restaurant?.cuisine || 'Restaurant').trim(),
        overview: (
          resolved.restaurant?.overview ||
          'Menu ingredients audited for dietary and allergen compatibility.'
        ).trim(),
        placeId: selectedBranch?.placeId,
        mapsUrl: sanitizeExternalUrl(mapsLinks[0]?.uri),
        dishes: normalizedDishes,
        expiresAtMs: Math.floor(Date.now() + 29 * 24 * 60 * 60 * 1000),
        updatedAtMs: Date.now(),
      };

      const allLinks = [...mapsLinks, ...searchLinks];
      setCached(rawMenuCacheKey, { taggedMenu, groundingLinks: allLinks });

      const payload = evaluateTaggedMenu(taggedMenu, validatedProfile, allLinks, 'live');
      if (streamRequested) {
        sendSseEvent(res, 'done', { payload });
        res.end();
        return;
      }
      res.json(payload);
    } catch (error) {
      console.error('Error in /api/search/restaurant:', error);
      const info = extractApiErrorInfo(error);
      if (streamStarted) {
        sendSseEvent(res, 'error', { status: info.status, error: info.message });
        res.end();
        return;
      }
      res.status(info.status).json({ error: info.message });
    }
  });

  // Tab 3: Explore by City
  app.post('/api/search/city', requireSecureSearchRequest, async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const streamRequested = wantsSseStream(req, body);
    let streamStarted = false;
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const city = sanitizeSingleLine(body.city, 100);
      const normalizedCuisine = sanitizeSingleLine(body.cuisine, 60);
      const latLng = sanitizeLatLng(body.latLng);
      const validatedProfile = sanitizeDietaryProfile(body.profile);

      if (!city) {
        res.status(400).json({ error: 'Please provide a city or zip code.' });
        return;
      }
      if (!validatedProfile) {
        res.status(400).json({ error: 'Please select a diet profile before searching.' });
        return;
      }

      const forceRefresh = Boolean(body.forceRefresh);
      const cacheKey = buildCacheKey('city-v3-reviews', [
        normalizeServerCityKey(city) || city.toLowerCase(),
        normalizeServerCuisineKey(normalizedCuisine) || normalizedCuisine.toLowerCase(),
        validatedProfile,
      ]);
      if (!forceRefresh) {
        const cached = getCached<CityExploreResponse>(cacheKey);
        if (cached) {
          if (streamRequested) {
            startSseStream(res);
            sendSseEvent(res, 'done', { payload: cached });
            res.end();
          } else {
            res.json(cached);
          }
          return;
        }
      }

      const budget = consumeDailyLiveSearchBudget();
      if (!budget.allowed) {
        res.setHeader('Retry-After', String(budget.retryAfterSec));
        res.status(429).json({
          error: 'DietGuard has reached its daily live search capacity. Please try again later.',
        });
        return;
      }

      const ai = getAiClient();
      const policy = buildStrictDietaryPolicy(validatedProfile);
      const toolConfig = buildRetrievalConfig(latLng);
      const cuisineScopeLabel = normalizedCuisine ? `${normalizedCuisine} ` : '';

      // Run Google Maps place lookup and Google Search dietary ranking in parallel
      const mapsPrompt = normalizedCuisine
        ? `Find 8 to 10 real, well-known ${normalizedCuisine} restaurants in "${city}". Output one line per restaurant formatted cleanly as: Exact Name — Street Address — Cuisine — X.X/5 (N reviews) whenever Google Maps shows a star rating and review count.`
        : `Find 8 to 10 real, well-known restaurants in "${city}" across varied cuisines (including pure vegetarian / Indian / Swaminarayan / Jain-friendly kitchens if present in the city, plus Mediterranean, Italian, Thai, Mexican, and American restaurants). Output one line per restaurant formatted cleanly as: Exact Name — Street Address — Cuisine — X.X/5 (N reviews) whenever Google Maps shows a star rating and review count.`;

      const searchPrompt = `You are a dietary dining analyst. Using Google Search, find and inspect 8 to 10 real, well-known ${cuisineScopeLabel}restaurants and their menus in "${city}" for how well they fit the user's exact dietary and allergen profile.
Prioritize each restaurant's official website and official allergen/nutrition guide first (falling back to public menu listings only when no official menu is published), and write concise, original factual notes.
For "googleRating" and "googleReviewCount": include them whenever Google Search results show a verified Google rating (1.0–5.0) and Google review count integer (for example, 4.6 and 1240); set to null only if not shown in Google search results. Never guess or fabricate ratings.

STRICT DIETARY & ALLERGEN RULES TO ENFORCE:
${policy}

TASK:
Evaluate 8 to 10 real ${cuisineScopeLabel}restaurants in "${city}". Do NOT list individual dish names. Output each restaurant as soon as you evaluate it (no need to sort—our server ranks them afterward). For each restaurant provide accurate, honest integer counts across their typical menu mains/entrees:
- "readyCount": number of menu mains that are naturally safe as-is under ALL rules above.
- "tweaksCount": number of menu mains that become safe ONLY with realistic kitchen modifications (omitting garnish/cheese/garlic/sauce, OR selecting dedicated Jain / Swaminarayan / Vegan preparation at kitchens like Honest Indian Vegetarian or Jay Bhavani that support custom prep on their dishes—even if hidden inside an online dish modal).
- "avoidCount": number of popular menu mains to avoid (meat/seafood, pre-simmered blocked bases at kitchens without Jain/Swaminarayan prep, blocked root vegetables/eggs/allergens).
Include a realistic mix across ${normalizedCuisine ? `local ${normalizedCuisine} kitchens` : 'the city'}—highlight top 8+ safe-option kitchens if they exist in "${city}", mid-tier spots, and caution spots with 0–1 safe options.

Return ONLY a single valid JSON object (inside a \`\`\`json code block) matching this structure:
{
  "summary": "2-sentence overview of ${cuisineScopeLabel}dining options in ${city} for ${validatedProfile.diet}.",
  "restaurants": [
    {
      "restaurantName": "Exact real restaurant name",
      "address": "Full street address",
      "cuisine": "Cuisine type",
      "readyCount": 8,
      "tweaksCount": 4,
      "avoidCount": 3,
      "notes": "1 concise sentence on why this kitchen scores this way",
      "googleRating": 4.6,
      "googleReviewCount": 1240
    }
  ]
}`;

      type RawCityRestaurant = {
        restaurantName: string;
        address: string;
        cuisine: string;
        readyCount?: number;
        tweaksCount?: number;
        avoidCount?: number;
        safeMainDishCount?: number;
        modifiableMainDishCount?: number;
        notes: string;
        googleRating?: number | null;
        googleReviewCount?: number | null;
      };

      const mapRawCityRestaurant = (
        r: RawCityRestaurant,
        idx: number,
        mapsText: string,
        mapsLinks: GroundingLink[],
      ): CityRestaurantRank => {
        const tweaksCount = Math.max(
          0,
          Number(r.tweaksCount ?? r.modifiableMainDishCount) || 0,
        );
        const readyCount = Math.max(
          0,
          Number(
            r.readyCount ??
              (typeof r.safeMainDishCount === 'number'
                ? Math.max(0, r.safeMainDishCount - tweaksCount)
                : 0),
          ) || 0,
        );
        const avoidCount = Math.max(0, Number(r.avoidCount) || 0);
        const totalSafe = readyCount + tweaksCount;
        const badgeTier: 'green' | 'yellow' | 'red' =
          totalSafe >= 8 ? 'green' : totalSafe >= 2 ? 'yellow' : 'red';
        const matchingMap = findMatchingMapsLink(mapsLinks, r.restaurantName || '');
        const mapsFallback = extractGoogleRatingFromMapsText(mapsText, r.restaurantName || '');
        const googleRating = sanitizeGoogleRating(r.googleRating) ?? mapsFallback.googleRating;
        const googleReviewCount =
          sanitizeGoogleReviewCount(r.googleReviewCount) ?? mapsFallback.googleReviewCount;

        return {
          id: sanitizeId(r.restaurantName || 'restaurant', idx),
          restaurantName: r.restaurantName || 'Restaurant',
          address: r.address || '',
          cuisine: r.cuisine || 'Restaurant',
          readyCount,
          tweaksCount,
          avoidCount,
          safeMainDishCount: totalSafe,
          modifiableMainDishCount: tweaksCount,
          badgeTier,
          notes: r.notes || '',
          mapsUrl: sanitizeExternalUrl(matchingMap?.uri),
          ...(googleRating !== undefined ? { googleRating } : {}),
          ...(googleReviewCount !== undefined ? { googleReviewCount } : {}),
        };
      };

      if (streamRequested) {
        startSseStream(res);
        streamStarted = true;
        sendSseEvent(res, 'status', { phase: 'searching' });

        let latestMaps: { text: string; links: GroundingLink[]; hitQuota: boolean } = {
          text: '',
          links: [],
          hitQuota: false,
        };
        const mapsPromise = callMapsGroundingSafe(ai, mapsPrompt, toolConfig).then((m) => {
          latestMaps = m;
          return m;
        });

        let accumulatedText = '';
        const searchLinks: GroundingLink[] = [];
        const seenSearchUris = new Set<string>();
        const reader = new IncrementalJsonSearchReader<RawCityRestaurant, string>(
          'restaurants',
          'summary',
          'string',
        );
        let streamedIdx = 0;

        for await (const { deltaText, chunk } of callSearchGroundingStreamWithRetry(
          ai,
          searchPrompt,
          ThinkingLevel.LOW,
        )) {
          if (clientClosed) return;
          mergeGroundingLinks(searchLinks, seenSearchUris, extractGroundingLinks(chunk));
          if (!deltaText) continue;
          accumulatedText += deltaText;
          const { meta, items } = reader.feed(accumulatedText);
          if (meta) {
            sendSseEvent(res, 'meta', { summary: meta });
          }
          for (const rawItem of items) {
            if (rawItem && rawItem.restaurantName) {
              const formatted = mapRawCityRestaurant(
                rawItem,
                streamedIdx,
                latestMaps.text,
                latestMaps.links,
              );
              streamedIdx += 1;
              sendSseEvent(res, 'item', { restaurant: formatted });
            }
          }
        }

        const { text: mapsText, links: mapsLinks } = await mapsPromise;
        if (clientClosed) return;

        const parsed = parseJsonFromText<{
          summary: string;
          restaurants: RawCityRestaurant[];
        }>(accumulatedText);

        const resolved =
          parsed && Array.isArray(parsed.restaurants)
            ? parsed
            : await normalizeWithSchema<{
                summary: string;
                restaurants: RawCityRestaurant[];
              }>(
                ai,
                accumulatedText || mapsText,
                {
                  type: Type.OBJECT,
                  properties: {
                    summary: { type: Type.STRING },
                    restaurants: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          restaurantName: { type: Type.STRING },
                          address: { type: Type.STRING },
                          cuisine: { type: Type.STRING },
                          readyCount: { type: Type.INTEGER },
                          tweaksCount: { type: Type.INTEGER },
                          avoidCount: { type: Type.INTEGER },
                          notes: { type: Type.STRING },
                          googleRating: { type: Type.NUMBER },
                          googleReviewCount: { type: Type.INTEGER },
                        },
                      },
                    },
                  },
                },
                'Convert the city restaurant ranking analysis into clean JSON with readyCount, tweaksCount, and avoidCount integers.',
              );

        const ranked = (resolved.restaurants || [])
          .map((r, idx) => mapRawCityRestaurant(r, idx, mapsText, mapsLinks))
          .sort(
            (a, b) =>
              b.safeMainDishCount - a.safeMainDishCount || b.readyCount - a.readyCount,
          );

        const payload: CityExploreResponse = {
          mode: 'city',
          city,
          cuisine: normalizedCuisine || undefined,
          summary:
            resolved.summary ||
            `Ranked ${ranked.length} ${cuisineScopeLabel}restaurants in ${city} by Ready, Tweaks, and Avoid dish counts.`,
          restaurants: ranked,
          groundingLinks: [...mapsLinks, ...searchLinks],
        };

        setCached(cacheKey, payload);
        sendSseEvent(res, 'done', { payload });
        res.end();
        return;
      }

      const [{ text: mapsText, links: mapsLinks }, searchResp] = await Promise.all([
        callMapsGroundingSafe(ai, mapsPrompt, toolConfig),
        callSearchGroundingWithRetry(ai, searchPrompt, false, ThinkingLevel.LOW),
      ]);
      const searchLinks = extractGroundingLinks(searchResp);

      const parsed = parseJsonFromText<{
        summary: string;
        restaurants: RawCityRestaurant[];
      }>(searchResp.text);

      const resolved =
        parsed && Array.isArray(parsed.restaurants)
          ? parsed
          : await normalizeWithSchema<{
              summary: string;
              restaurants: RawCityRestaurant[];
            }>(
              ai,
              searchResp.text || mapsText,
              {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  restaurants: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        restaurantName: { type: Type.STRING },
                        address: { type: Type.STRING },
                        cuisine: { type: Type.STRING },
                        readyCount: { type: Type.INTEGER },
                        tweaksCount: { type: Type.INTEGER },
                        avoidCount: { type: Type.INTEGER },
                        notes: { type: Type.STRING },
                        googleRating: { type: Type.NUMBER },
                        googleReviewCount: { type: Type.INTEGER },
                      },
                    },
                  },
                },
              },
              'Convert the city restaurant ranking analysis into clean JSON with readyCount, tweaksCount, and avoidCount integers.',
            );

      const ranked = (resolved.restaurants || [])
        .map((r, idx) => mapRawCityRestaurant(r, idx, mapsText, mapsLinks))
        .sort(
          (a, b) =>
            b.safeMainDishCount - a.safeMainDishCount || b.readyCount - a.readyCount,
        );

      const payload: CityExploreResponse = {
        mode: 'city',
        city,
        cuisine: normalizedCuisine || undefined,
        summary:
          resolved.summary ||
          `Ranked ${ranked.length} ${cuisineScopeLabel}restaurants in ${city} by Ready, Tweaks, and Avoid dish counts.`,
        restaurants: ranked,
        groundingLinks: [...mapsLinks, ...searchLinks],
      };

      setCached(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      console.error('Error in /api/search/city:', error);
      const info = extractApiErrorInfo(error);
      if (streamStarted) {
        sendSseEvent(res, 'error', { status: info.status, error: info.message });
        res.end();
        return;
      }
      res.status(info.status).json({ error: info.message });
    }
  });

  // Tab 4: Scan Physical Menu Photos (Gemini Vision -> 14-flag ingredient tagging -> instant local evaluation)
  app.post(
    '/api/search/menu-scan',
    requireSecureSearchRequest,
    menuScanRateLimitMiddleware,
    async (req, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const images = sanitizeMenuScanImages(body.images);
        const validatedProfile = sanitizeDietaryProfile(body.profile);
        const hintRestaurantName = sanitizeSingleLine(body.restaurantName, 140);
        const hintCity = sanitizeSingleLine(body.city, 100);
        const selectedBranch = sanitizeSelectedBranch(body.selectedBranch);

        if (!images) {
          res.status(400).json({
            error:
              'Please add 1 to 4 clear menu photos (JPEG, PNG, or WebP) before scanning.',
          });
          return;
        }
        if (!validatedProfile) {
          res.status(400).json({
            error: 'Please select a diet profile above before scanning a menu.',
          });
          return;
        }

        const budget = consumeDailyLiveSearchBudget();
        if (!budget.allowed) {
          res.setHeader('Retry-After', String(budget.retryAfterSec));
          res.status(429).json({
            error:
              'DietGuard has reached its daily live scan capacity. Please try again later.',
          });
          return;
        }

        const ai = getAiClient();
        const hintLine = selectedBranch?.name || hintRestaurantName
          ? `Optional diner hint: restaurant may be "${selectedBranch?.name || hintRestaurantName}"${selectedBranch?.formattedAddress || hintCity ? ` in/near "${selectedBranch?.formattedAddress || hintCity}"` : ''}.`
          : 'No restaurant name was typed yet—detect the restaurant name, address, and cuisine ONLY if clearly printed on the menu image(s).';

        const visionPrompt = `You are a culinary menu OCR & allergen auditing specialist. Inspect the ${images.length} uploaded photo(s).
${hintLine}

STEP 1 — VALIDITY CHECK:
Determine whether these photo(s) actually show a readable restaurant/cafe/catering food or drink menu.
- If the photo(s) are NOT a menu (e.g., blank, scenery, face, receipt without menu dishes, or completely blurry/unreadable), set "isMenuImage": false, provide a short polite "rejectionReason", and return an empty "dishes" array.

STEP 2 — EXTRACT RESTAURANT METADATA:
- "detectedRestaurantName": exact restaurant name printed on the menu (or "" if not visibly printed).
- "detectedAddress": street address or city printed on the menu (or "" if not printed).
- "detectedCuisine": primary cuisine type inferred from the menu (e.g., "Indian", "Italian", "Thai", "American", "Mexican", "Cafe").
- "restaurantNameConfidence": "high" if clearly printed as a header/logo on the menu, "medium" if partially visible, "low" if not printed.
- "overview": 1–2 concise sentences summarizing how vegetarian/custom-prep/allergen-friendly these scanned menu pages appear.

STEP 3 — EXTRACT & TAG EVERY READABLE DISH ACROSS ALL PHOTOS (up to 70 dishes, skip duplicates across overlapping photos):
For EACH readable dish:
- "dishName": exact dish name as printed on the menu.
- "category": exact menu section heading (e.g., "Appetizers", "Mains", "Flatbreads", "Sides", "Desserts").
- "description": printed description/ingredients from the menu (concise).
- "ingredients": array of key visible AND standard-recipe hidden ingredients.
- Be honest about real restaurant culinary prep even when a printed menu omits hidden bases:
  * Standard Indian curries/gravies/samosas/chutneys typically contain onion, garlic, ginger, or potato unless the menu explicitly states Jain / Swaminarayan / No Onion-Garlic (or the photo/ordering popup explicitly shows Swaminarayan / Jain / Vegan preparation checkboxes).
  * Traditional Pad Thai / Thai curries often contain fish sauce or shrimp paste; pesto uses pine nuts + garlic + Parmigiano-Reggiano (animal rennet); mayo/aioli/ranch/brioche/tiramisu contain eggs; naan/roti/pasta/soy sauce contain wheat/gluten.
  * Do NOT confuse an optional side dressing/cheese garnish with the core dish—tag it in "contains" AND add that flag to "modifiableFlags" with a concrete tip in "modificationTips" (e.g., "Order without Parmesan garnish" or "Hold the side ranch dressing").
- Tag ALL 14 boolean flags in "contains":
  meatOrPoultry, fishOrSeafood, eggs, dairy, animalRennetOrGelatin, alliums, alcoholOrWineVinegar, rootVegetables, honeyOrFigs, peanuts, treeNuts, soy, wheatOrGluten, sesame.
- "modifiableFlags": ONLY true flags in "contains" that the kitchen can realistically omit or substitute on order (including alliums/rootVegetables/dairy if the scanned menu or ordering modal explicitly offers Jain / Swaminarayan / Vegan preparation). Otherwise, NEVER mark pre-simmered core ingredients (batch onion-garlic curry base, meat in a meat entree, potato inside samosa) as modifiable.
- "modificationTips": object mapping each flag in "modifiableFlags" to a short actionable server request.
- "notes": 1 short sentence of practical ordering insight (e.g., "Printed as vegan/GF; confirm shared fryer" or "Traditional curry base typically includes onion, garlic & ginger").`;

        const boolProps = {
          meatOrPoultry: { type: Type.BOOLEAN },
          fishOrSeafood: { type: Type.BOOLEAN },
          eggs: { type: Type.BOOLEAN },
          dairy: { type: Type.BOOLEAN },
          animalRennetOrGelatin: { type: Type.BOOLEAN },
          alliums: { type: Type.BOOLEAN },
          alcoholOrWineVinegar: { type: Type.BOOLEAN },
          rootVegetables: { type: Type.BOOLEAN },
          honeyOrFigs: { type: Type.BOOLEAN },
          peanuts: { type: Type.BOOLEAN },
          treeNuts: { type: Type.BOOLEAN },
          soy: { type: Type.BOOLEAN },
          wheatOrGluten: { type: Type.BOOLEAN },
          sesame: { type: Type.BOOLEAN },
        };

        const responseSchema = {
          type: Type.OBJECT,
          properties: {
            isMenuImage: { type: Type.BOOLEAN },
            rejectionReason: { type: Type.STRING },
            detectedRestaurantName: { type: Type.STRING },
            detectedAddress: { type: Type.STRING },
            detectedCuisine: { type: Type.STRING },
            restaurantNameConfidence: { type: Type.STRING },
            overview: { type: Type.STRING },
            dishes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dishName: { type: Type.STRING },
                  category: { type: Type.STRING },
                  description: { type: Type.STRING },
                  ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
                  contains: { type: Type.OBJECT, properties: boolProps },
                  modifiableFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
                  modificationTips: { type: Type.OBJECT },
                  notes: { type: Type.STRING },
                },
              },
            },
          },
          required: ['isMenuImage', 'dishes'],
        };

        const parts = [
          ...images.map((img) => ({
            inlineData: {
              mimeType: img.mimeType,
              data: img.data,
            },
          })),
          { text: visionPrompt },
        ];

        const visionResp = await ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema,
          },
        });

        type RawScanResponse = {
          isMenuImage?: boolean;
          rejectionReason?: string;
          detectedRestaurantName?: string;
          detectedAddress?: string;
          detectedCuisine?: string;
          restaurantNameConfidence?: string;
          overview?: string;
          dishes?: unknown[];
        };

        const parsed = parseJsonFromText<RawScanResponse>(visionResp.text);
        if (!parsed) {
          res.status(422).json({
            error:
              'We could not read dishes clearly from the photo(s). Try retaking in bright lighting with the menu text in focus.',
          });
          return;
        }

        if (parsed.isMenuImage === false) {
          res.status(422).json({
            error:
              sanitizeSingleLine(parsed.rejectionReason, 220) ||
              'This photo does not appear to be a readable restaurant menu. Please snap a clear photo of the food menu pages.',
          });
          return;
        }

        const normalizedDishes = normalizeTaggedDishes(parsed.dishes);
        if (normalizedDishes.length === 0) {
          res.status(422).json({
            error:
              'No readable menu dishes were detected. Try moving closer to the menu text or uploading a sharper photo.',
          });
          return;
        }

        const detectedRestaurantName = sanitizeSingleLine(
          parsed.detectedRestaurantName,
          140,
        );
        const detectedAddress = sanitizeSingleLine(parsed.detectedAddress, 220);
        const detectedCuisine =
          sanitizeSingleLine(parsed.detectedCuisine, 60) || 'Restaurant';
        const rawConfidence = String(parsed.restaurantNameConfidence || '').toLowerCase();
        const restaurantNameConfidence: 'high' | 'medium' | 'low' =
          rawConfidence === 'high' || rawConfidence === 'medium'
            ? rawConfidence
            : detectedRestaurantName
              ? 'medium'
              : 'low';

        const resolvedName =
          selectedBranch?.name ||
          hintRestaurantName ||
          detectedRestaurantName ||
          'Scanned Menu';
        const resolvedAddress =
          selectedBranch?.formattedAddress ||
          hintCity ||
          detectedAddress ||
          'Physical menu photo scan';
        const mapsUrl = selectedBranch?.placeId
          ? sanitizeExternalUrl(
              `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(selectedBranch.placeId)}`,
            )
          : undefined;

        const taggedMenu: CachedRestaurantMenu = {
          menuId: buildMenuCacheId(
            resolvedName,
            resolvedAddress,
            selectedBranch?.placeId,
          ),
          restaurantName: resolvedName,
          address: resolvedAddress,
          cuisine: detectedCuisine,
          overview:
            sanitizeSingleLine(parsed.overview, 580) ||
            `Extracted ${normalizedDishes.length} dishes from ${images.length} menu photo${images.length === 1 ? '' : 's'} for instant dietary screening.`,
          placeId: selectedBranch?.placeId,
          mapsUrl,
          menuSource: 'camera',
          dishes: normalizedDishes,
          expiresAtMs: Math.floor(Date.now() + 29 * 24 * 60 * 60 * 1000),
          updatedAtMs: Date.now(),
        };

        const evaluated = evaluateTaggedMenu(
          taggedMenu,
          validatedProfile,
          [],
          'camera',
        );

        const apiPayload: MenuScanApiResponse = {
          result: evaluated,
          detectedRestaurantName,
          detectedAddress,
          detectedCuisine,
          restaurantNameConfidence,
          extractedDishCount: normalizedDishes.length,
        };

        res.json(apiPayload);
      } catch (error) {
        console.error('Error in /api/search/menu-scan:', error);
        const info = extractApiErrorInfo(error);
        res.status(info.status).json({ error: info.message });
      }
    },
  );

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use('/{*path}', async (req, res, next) => {
      try {
        const template = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`DietGuard server running on http://0.0.0.0:${PORT}`);
  });
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 120_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
