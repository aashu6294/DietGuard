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
  DietaryProfile,
  DietType,
  FoodSearchResponse,
  GroundingLink,
  SelectedBranch,
} from './src/types.ts';
import {
  buildMenuCacheId,
  evaluateTaggedMenu,
  normalizeTaggedDishes,
} from './src/lib/dietEvaluator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';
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

  return {
    status: code >= 400 && code < 600 ? code : 500,
    message: parsedMessage,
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
) {
  let lastError: unknown;

  if (!skipPrimaryIfQuotaHit) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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

const VALID_DIETS: ReadonlySet<DietType> = new Set([
  'lacto-ovo-vegetarian',
  'lacto-vegetarian',
  'swaminarayan',
  'jain',
]);

function isValidDiet(diet: unknown): diet is DietType {
  return typeof diet === 'string' && VALID_DIETS.has(diet as DietType);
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
- If a dish CAN be made safe by clear kitchen modifications (e.g. "Request no garlic, omit pine nuts, substitute vegan cheese or no Parmesan"), classify it as "modifiable" / "Order with Tweaks" and write exact, actionable modification instructions.
- If a dish's core base cannot practically be altered (e.g. pre-simmered onion-garlic makhani gravy, potato samosa for Jain, bone broth ramen), classify it as "avoid" / "Do Not Order" (and omit from safe recommendations in Food Item search unless modifiable).`;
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

    if (maps?.uri && !seen.has(maps.uri)) {
      seen.add(maps.uri);
      const snippet =
        maps.placeAnswerSources?.reviewSnippets
          ?.map((s) => s.content || s.text || '')
          .filter(Boolean)
          .slice(0, 1)
          .join(' ') || undefined;
      links.push({
        title: maps.title || 'Google Maps Place',
        uri: maps.uri,
        source: 'maps',
        snippet,
      });
    }

    const web = chunk.web as { uri?: string; title?: string } | undefined;
    if (web?.uri && !seen.has(web.uri)) {
      seen.add(web.uri);
      links.push({
        title: web.title || web.uri,
        uri: web.uri,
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

async function normalizeWithSchema<T>(
  ai: GoogleGenAI,
  rawAnalysisText: string,
  schema: Record<string, unknown>,
  instruction: string,
): Promise<T> {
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
  app.use(express.json({ limit: '1mb' }));

  // Silent approximate area detection (no browser permission prompt)
  app.get('/api/location/approx', async (req, res) => {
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
  app.get('/api/location/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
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
  app.post('/api/search/food', async (req, res) => {
    try {
      const { foodItem, city, latLng, profile } = req.body as {
        foodItem?: string;
        city?: string;
        latLng?: { latitude: number; longitude: number };
        profile?: DietaryProfile;
      };

      if (!foodItem?.trim() || !city?.trim() || !profile) {
        res.status(400).json({ error: 'Please provide both a food item and a city or zip code.' });
        return;
      }
      if (!isValidDiet(profile.diet)) {
        res.status(400).json({ error: 'Please select a diet profile before searching.' });
        return;
      }
      const validatedProfile = { ...profile, diet: profile.diet };

      const cacheKey = buildCacheKey('food', [
        foodItem.trim().toLowerCase(),
        city.trim().toLowerCase(),
        profile,
      ]);
      const cached = getCached<FoodSearchResponse>(cacheKey);
      if (cached) {
        res.json(cached);
        return;
      }

      const ai = getAiClient();
      const policy = buildStrictDietaryPolicy(validatedProfile);
      const toolConfig = buildRetrievalConfig(latLng);

      // Step 1: Google Maps Grounding (resilient to Maps tool quota limits)
      const mapsPrompt = `Find 5 to 6 real, currently operating restaurants in or near "${city.trim()}" that serve "${foodItem.trim()}" or closely related dishes that could fit or be adapted for this diner's cuisine style. Include each restaurant's exact name, full street address, neighborhood/distance, and cuisine type.`;
      const { text: mapsText, links: mapsLinks, hitQuota: mapsHitQuota } =
        await callMapsGroundingSafe(ai, mapsPrompt, toolConfig);

      // Step 2: Google Search Grounding for live menu inspection & strict dietary rules
      const searchPrompt = `You are a culinary dietary safety specialist. Using Google Search, look up real restaurants and their actual menus/ingredients in "${city.trim()}" for "${foodItem.trim()}" (or a direct menu equivalent):

${mapsText ? `VERIFIED GOOGLE MAPS RESTAURANTS:\n${mapsText}\n` : `Find 5 to 6 real, currently operating restaurants in "${city.trim()}" via Google Search.\n`}
STRICT DIETARY & ALLERGEN RULES TO ENFORCE:
${policy}

TASK:
Evaluate which real restaurants in "${city.trim()}" serve "${foodItem.trim()}" (or a direct menu equivalent) that is either:
- "safe": safe as normally prepared on their menu under ALL active rules above, OR
- "modifiable": can be made safe with explicit, realistic kitchen modifications (list the exact required modifications clearly, e.g. "Ask for no garlic, omit pine nuts, request without Parmesan or verify vegetarian rennet").
Do NOT include dishes that cannot be adapted safely.

Return ONLY a single valid JSON object (inside a \`\`\`json code block) matching this exact structure:
{
  "summary": "2-sentence overview of safe vs modifiable availability for ${foodItem.trim()} in ${city.trim()} under ${profile.diet}.",
  "restaurants": [
    {
      "restaurantName": "Exact real restaurant name",
      "address": "Full street address",
      "cuisine": "Cuisine type",
      "areaOrDistance": "Neighborhood or area in ${city.trim()}",
      "dishName": "Actual menu dish name",
      "dishDescription": "Brief menu description of the dish",
      "safetyStatus": "safe" or "modifiable",
      "verdictSummary": "Why it passes or what ingredient needs attention",
      "requiredModifications": "Exact kitchen modifications needed (empty string if safe as-is)",
      "crossContactNote": "Specific shared prep/fryer/cheese rennet or sauce cross-contact note to verify with server"
    }
  ]
}`;

      const searchResp = await callSearchGroundingWithRetry(ai, searchPrompt, mapsHitQuota);

      const searchLinks = extractGroundingLinks(searchResp);
      let parsed = parseJsonFromText<{
        summary: string;
        restaurants: Array<{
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
        }>;
      }>(searchResp.text);

      const resolved =
        parsed && Array.isArray(parsed.restaurants)
          ? parsed
          : await normalizeWithSchema<{
              summary: string;
              restaurants: Array<{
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
              }>;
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
                      },
                    },
                  },
                },
              },
              'Convert the dietary restaurant analysis into clean JSON.',
            );

      const payload: FoodSearchResponse = {
        mode: 'food',
        foodItem: foodItem.trim(),
        city: city.trim(),
        summary: resolved.summary || `Verified results for ${foodItem.trim()} in ${city.trim()}.`,
        restaurants: (resolved.restaurants || []).map((r, idx) => {
          const matchingMap = mapsLinks.find((m) =>
            m.title.toLowerCase().includes(r.restaurantName.toLowerCase().slice(0, 10)),
          );
          return {
            id: sanitizeId(`${r.restaurantName}-${r.dishName}`, idx),
            restaurantName: r.restaurantName,
            address: r.address,
            cuisine: r.cuisine || 'Restaurant',
            areaOrDistance: r.areaOrDistance || city.trim(),
            dishName: r.dishName,
            dishDescription: r.dishDescription,
            safetyStatus: r.safetyStatus === 'safe' ? 'safe' : 'modifiable',
            verdictSummary: r.verdictSummary,
            requiredModifications: r.requiredModifications || '',
            crossContactNote: r.crossContactNote || 'Confirm shared prep surfaces and utensils with your server.',
            mapsUrl: matchingMap?.uri,
          };
        }),
        groundingLinks: [...mapsLinks, ...searchLinks],
      };

      setCached(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      console.error('Error in /api/search/food:', error);
      const info = extractApiErrorInfo(error);
      res.status(info.status).json({ error: info.message });
    }
  });

  // Tab 2: Search by Restaurant (returns diet-agnostic ingredient-tagged menu + deterministic evaluation)
  app.post('/api/search/restaurant', async (req, res) => {
    try {
      const { restaurantName, city, latLng, selectedBranch, profile, forceRefresh } = req.body as {
        restaurantName?: string;
        city?: string;
        latLng?: { latitude: number; longitude: number };
        selectedBranch?: SelectedBranch;
        profile?: DietaryProfile;
        forceRefresh?: boolean;
      };

      const targetName = (selectedBranch?.name || restaurantName || '').trim();
      if (!targetName || !profile) {
        res.status(400).json({ error: 'Please provide a restaurant name.' });
        return;
      }
      if (!isValidDiet(profile.diet)) {
        res.status(400).json({ error: 'Please select a diet profile before searching.' });
        return;
      }
      const validatedProfile = { ...profile, diet: profile.diet };

      const branchCoords = selectedBranch?.latLng ?? latLng;
      const targetLocationText =
        selectedBranch?.formattedAddress?.trim() ||
        city?.trim() ||
        (branchCoords
          ? `near coordinates ${branchCoords.latitude.toFixed(4)}, ${branchCoords.longitude.toFixed(4)}`
          : 'nearest operating branch');

      // Diet-agnostic server RAM cache so switching diets/allergens uses 0 Gemini calls
      const rawMenuCacheKey = buildCacheKey('restaurant-tagged-v3', [
        targetName.toLowerCase(),
        targetLocationText.toLowerCase(),
        selectedBranch?.placeId || '',
      ]);
      if (!forceRefresh) {
        const cachedRaw = getCached<{
          taggedMenu: CachedRestaurantMenu;
          groundingLinks: GroundingLink[];
        }>(rawMenuCacheKey);
        if (cachedRaw) {
          res.json(
            evaluateTaggedMenu(
              cachedRaw.taggedMenu,
              validatedProfile,
              cachedRaw.groundingLinks,
              'live',
            ),
          );
          return;
        }
      }

      const ai = getAiClient();
      const toolConfig = buildRetrievalConfig(branchCoords);

      // Step 1: Google Maps Grounding (skip if branch was already verified via Places Autocomplete)
      const hasVerifiedBranch = Boolean(selectedBranch?.formattedAddress?.trim());
      let mapsText = '';
      let mapsLinks: GroundingLink[] = [];
      let mapsHitQuota = false;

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
        }
      } else {
        const mapsPrompt = `Locate the nearest operating branch of "${targetName}" ${city?.trim() ? `in or near "${city.trim()}"` : branchCoords ? `nearest to coordinates (${branchCoords.latitude}, ${branchCoords.longitude})` : ''} on Google Maps. Provide its official name, full street address, cuisine style, and brief summary.`;
        const mapsResult = await callMapsGroundingSafe(ai, mapsPrompt, toolConfig);
        mapsText = mapsResult.text;
        mapsLinks = mapsResult.links;
        mapsHitQuota = mapsResult.hitQuota;
      }

      // Step 2: Google Search Grounding to fetch actual menu items and produce accurate, diet-agnostic ingredient tags
      const searchPrompt = `You are a culinary ingredient & allergen menu auditor. Using Google Search, look up the real current menu, vegetarian/vegan options, allergen/ingredient guide, and verified street address of "${targetName}" (${targetLocationText}).

${mapsText ? `GOOGLE MAPS PLACE DETAILS:\n${mapsText}\n` : ''}
TASK:
Audit 24 to 34 real signature dishes from "${targetName}"'s actual menu. If the restaurant has a large menu (such as a national chain), DO NOT omit popular vegetarian or plant-based items—prioritize comprehensive coverage of:
1. Naturally meat-free, egg-free, and plant-forward Appetizers, Small Plates, Salads, Bowls, Pastas, Flatbreads/Pizzas, Veggie Burgers, Sides, and Desserts (for example: crispy/tempura cauliflower like Korean Fried Cauliflower, lettuce wraps, avocado toast, edamame, hummus, meatless pastas, etc.).
2. Dishes that become safe by omitting a side dressing, cheese garnish, egg, or meat.
3. Plus 5 to 6 popular non-vegetarian or non-modifiable dishes (so diners also clearly see what to avoid).

For EACH dish, inspect its actual recipe and official allergen profile honestly:
- Do NOT confuse a **side dipping sauce or optional garnish** with the dish core! For example, if a dish like Korean Fried Cauliflower uses an egg-free rice-flour batter and soy/chili glaze, and only comes with a **side of Ranch dressing** (which contains eggs/dairy), set \`eggs: true, dairy: true\` in \`contains\` AND include \`"eggs"\` and \`"dairy"\` in \`modifiableFlags\` with tip \`"Order without the side of ranch dressing"\`.
- Do NOT ignore hidden ingredients: onion/garlic/ginger in standard curries, fish sauce/shrimp paste in Thai sauces, animal rennet in traditional Parmigiano-Reggiano/Pecorino/Romano (omit Parmesan = modifiable when it is a topping!), egg in mayonnaise/aioli/fresh egg pasta/brioche, pine nuts in pesto, cashews in korma/makhani, potato/carrot/ginger in samosas or stir-fries, or wine/mirin in sauces.
- Note shared-fryer cross-contact in \`notes\` rather than falsely flagging an egg-free batter as containing egg.

Tag EACH dish with exact booleans in "contains" for ALL 14 flags:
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
- "modifiableFlags": ONLY those true flags in "contains" that the kitchen can realistically omit or substitute on order (e.g. holding a side ranch/aioli dressing, omitting Parmesan cheese garnish, skipping pine nuts, cooking a stir-fry without garlic/scallions, requesting oil instead of butter). NEVER mark pre-simmered core ingredients (like onion/garlic/ginger in a batch curry base, potato inside a samosa, meat in a meat dish, or bone broth) as modifiable!
- "modificationTips": object mapping each flag listed in "modifiableFlags" to a short, concrete kitchen request (e.g. {"eggs": "Order without the side of ranch dressing", "dairy": "Order without butter or ranch dressing"}).

Return ONLY a single valid JSON object (inside a \`\`\`json code block) matching this exact structure:
{
  "restaurant": {
    "name": "Official restaurant name",
    "address": "Verified street address",
    "cuisine": "Cuisine type",
    "overview": "2-sentence overview of this kitchen's vegetarian, custom-prep, and allergen friendliness"
  },
  "dishes": [
    {
      "dishName": "Exact dish name from menu",
      "category": "Appetizer / Main / Bread / Side / Dessert",
      "description": "Brief menu description",
      "ingredients": ["key ingredient 1", "key ingredient 2"],
      "contains": {
        "meatOrPoultry": false,
        "fishOrSeafood": false,
        "eggs": false,
        "dairy": true,
        "animalRennetOrGelatin": false,
        "alliums": true,
        "alcoholOrWineVinegar": false,
        "rootVegetables": false,
        "honeyOrFigs": false,
        "peanuts": false,
        "treeNuts": false,
        "soy": false,
        "wheatOrGluten": true,
        "sesame": false
      },
      "modifiableFlags": ["dairy"],
      "modificationTips": {
        "dairy": "Request prepared with olive oil instead of butter and omit cheese"
      },
      "notes": "1-sentence preparation insight (e.g. made to order vs pre-simmered sauce, shared fryer note)"
    }
  ]
}`;

      const searchResp = await callSearchGroundingWithRetry(ai, searchPrompt, mapsHitQuota);
      const searchLinks = extractGroundingLinks(searchResp);

      type RawTaggedResponse = {
        restaurant: {
          name: string;
          address: string;
          cuisine: string;
          overview: string;
        };
        dishes: unknown[];
      };

      const parsed = parseJsonFromText<RawTaggedResponse>(searchResp.text);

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

      const resolved =
        parsed && parsed.restaurant && Array.isArray(parsed.dishes) && parsed.dishes.length > 0
          ? parsed
          : await normalizeWithSchema<RawTaggedResponse>(
              ai,
              searchResp.text || mapsText,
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
                        contains: { type: Type.OBJECT, properties: boolProps },
                        modifiableFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
                        modificationTips: { type: Type.OBJECT },
                        notes: { type: Type.STRING },
                      },
                    },
                  },
                },
              },
              'Convert the ingredient-tagged restaurant menu audit into clean JSON with all 14 boolean contains flags per dish.',
            );

      const resolvedName = (resolved.restaurant?.name || targetName).trim();
      const resolvedAddress = (
        resolved.restaurant?.address ||
        selectedBranch?.formattedAddress?.trim() ||
        city?.trim() ||
        'Nearest operating branch'
      ).trim();
      const normalizedDishes = normalizeTaggedDishes(resolved.dishes);

      const taggedMenu: CachedRestaurantMenu = {
        menuId: buildMenuCacheId(
          resolvedName,
          city?.trim() || resolvedAddress,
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
        mapsUrl: mapsLinks[0]?.uri,
        dishes: normalizedDishes,
        expiresAtMs: Math.floor(Date.now() + 20 * 24 * 60 * 60 * 1000),
        updatedAtMs: Date.now(),
      };

      const allLinks = [...mapsLinks, ...searchLinks];
      setCached(rawMenuCacheKey, { taggedMenu, groundingLinks: allLinks });

      const payload = evaluateTaggedMenu(taggedMenu, validatedProfile, allLinks, 'live');
      res.json(payload);
    } catch (error) {
      console.error('Error in /api/search/restaurant:', error);
      const info = extractApiErrorInfo(error);
      res.status(info.status).json({ error: info.message });
    }
  });

  // Tab 3: Explore by City
  app.post('/api/search/city', async (req, res) => {
    try {
      const { city, cuisine, latLng, profile } = req.body as {
        city?: string;
        cuisine?: string;
        latLng?: { latitude: number; longitude: number };
        profile?: DietaryProfile;
      };

      if (!city?.trim() || !profile) {
        res.status(400).json({ error: 'Please provide a city or zip code.' });
        return;
      }
      if (!isValidDiet(profile.diet)) {
        res.status(400).json({ error: 'Please select a diet profile before searching.' });
        return;
      }
      const validatedProfile = { ...profile, diet: profile.diet };
      const normalizedCuisine = (cuisine || '').trim();

      const cacheKey = buildCacheKey('city-v2-counts', [
        city.trim().toLowerCase(),
        normalizedCuisine.toLowerCase(),
        validatedProfile,
      ]);
      const cached = getCached<CityExploreResponse>(cacheKey);
      if (cached) {
        res.json(cached);
        return;
      }

      const ai = getAiClient();
      const policy = buildStrictDietaryPolicy(validatedProfile);
      const toolConfig = buildRetrievalConfig(latLng);

      // Step 1: Google Maps Grounding (resilient to Maps tool quota limits)
      const mapsPrompt = normalizedCuisine
        ? `Find 12 to 15 real, well-known ${normalizedCuisine} restaurants in "${city.trim()}". Provide exact names, street addresses, and cuisine styles.`
        : `Find 12 to 15 real, well-known restaurants in "${city.trim()}" across varied cuisines (including pure vegetarian / Indian / Swaminarayan / Jain-friendly kitchens if present in the city, plus Mediterranean, Italian, Thai, Mexican, and American restaurants). Provide exact names, street addresses, and cuisine styles.`;
      const { text: mapsText, links: mapsLinks, hitQuota: mapsHitQuota } =
        await callMapsGroundingSafe(ai, mapsPrompt, toolConfig);

      const cuisineScopeLabel = normalizedCuisine ? `${normalizedCuisine} ` : '';

      // Step 2: Google Search Grounding to estimate Ready / Tweaks / Avoid dish counts for 12–15 restaurants
      const searchPrompt = `You are a dietary dining analyst. Using Google Search, inspect 12 to 15 real ${cuisineScopeLabel}restaurants and their menus in "${city.trim()}" and rank them by how well they fit the user's exact dietary and allergen profile.

${mapsText ? `VERIFIED GOOGLE MAPS RESTAURANTS IN ${city.trim()}:\n${mapsText}\n` : `Find 12 to 15 real ${cuisineScopeLabel}restaurants in "${city.trim()}" via Google Search.\n`}
STRICT DIETARY & ALLERGEN RULES TO ENFORCE:
${policy}

TASK:
Evaluate 12 to 15 real ${cuisineScopeLabel}restaurants in "${city.trim()}". Do NOT list individual dish names. Instead, for each restaurant provide accurate, honest integer counts across their typical menu mains/entrees:
- "readyCount": number of menu mains that are naturally safe as-is under ALL rules above.
- "tweaksCount": number of menu mains that become safe ONLY with realistic kitchen modifications (omitting garnish/cheese/garlic/sauce, etc.).
- "avoidCount": number of popular menu mains to avoid (meat/seafood, pre-simmered blocked bases, blocked root vegetables/eggs/allergens).
Include a realistic mix across ${normalizedCuisine ? `local ${normalizedCuisine} kitchens` : 'the city'}—highlight top 8+ safe-option kitchens if they exist in "${city.trim()}", mid-tier spots, and caution spots with 0–1 safe options.
Sort the array descending by (readyCount + tweaksCount), breaking ties by readyCount descending.

Return ONLY a single valid JSON object (inside a \`\`\`json code block) matching this structure:
{
  "summary": "2-sentence overview of ${cuisineScopeLabel}dining options in ${city.trim()} for ${validatedProfile.diet}.",
  "restaurants": [
    {
      "restaurantName": "Exact real restaurant name",
      "address": "Full street address",
      "cuisine": "Cuisine type",
      "readyCount": 8,
      "tweaksCount": 4,
      "avoidCount": 3,
      "notes": "1 concise sentence on why this kitchen scores this way"
    }
  ]
}`;

      const searchResp = await callSearchGroundingWithRetry(ai, searchPrompt, mapsHitQuota);
      const searchLinks = extractGroundingLinks(searchResp);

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
      };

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
                      },
                    },
                  },
                },
              },
              'Convert the city restaurant ranking analysis into clean JSON with readyCount, tweaksCount, and avoidCount integers.',
            );

      const ranked = (resolved.restaurants || [])
        .map((r, idx) => {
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
          const matchingMap = mapsLinks.find((m) =>
            m.title.toLowerCase().includes(r.restaurantName.toLowerCase().slice(0, 10)),
          );
          return {
            id: sanitizeId(r.restaurantName, idx),
            restaurantName: r.restaurantName,
            address: r.address,
            cuisine: r.cuisine || 'Restaurant',
            readyCount,
            tweaksCount,
            avoidCount,
            safeMainDishCount: totalSafe,
            modifiableMainDishCount: tweaksCount,
            badgeTier,
            notes: r.notes || '',
            mapsUrl: matchingMap?.uri,
          };
        })
        .sort(
          (a, b) =>
            b.safeMainDishCount - a.safeMainDishCount || b.readyCount - a.readyCount,
        );

      const payload: CityExploreResponse = {
        mode: 'city',
        city: city.trim(),
        cuisine: normalizedCuisine || undefined,
        summary:
          resolved.summary ||
          `Ranked ${ranked.length} ${cuisineScopeLabel}restaurants in ${city.trim()} by Ready, Tweaks, and Avoid dish counts.`,
        restaurants: ranked,
        groundingLinks: [...mapsLinks, ...searchLinks],
      };

      setCached(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      console.error('Error in /api/search/city:', error);
      const info = extractApiErrorInfo(error);
      res.status(info.status).json({ error: info.message });
    }
  });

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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DietGuard server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
