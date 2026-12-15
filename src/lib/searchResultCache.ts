import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import type {
  CityDishHighlight,
  CityExploreResponse,
  CityRestaurantRank,
  DietaryProfile,
  DietType,
  FoodMatchRestaurant,
  FoodSearchResponse,
} from '../types';
import {
  db,
  ensureAnonymousSession,
  handleFirestoreError,
  isAdminUser,
  OperationType,
} from './firebase';

// 14 days in ms — safely under the 15-day (1296000000 ms) server-side rule ceiling
const SEARCH_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const COLLECTION = 'searchResultCache';

type ActiveDietaryProfile = DietaryProfile & { diet: DietType };

function isValidCacheId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(id);
}

function toMillis(val: unknown): number | undefined {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return undefined;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

const KEEP_PLURAL_FOOD_WORDS = new Set([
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

function singularizeFoodWord(word: string): string {
  if (word.length < 4 || KEEP_PLURAL_FOOD_WORDS.has(word)) return word;
  if (word.length >= 5 && word.endsWith('ies')) {
    return `${word.slice(0, -3)}y`;
  }
  if (
    word.length >= 5 &&
    (word.endsWith('ches') ||
      word.endsWith('shes') ||
      word.endsWith('xes') ||
      word.endsWith('zes'))
  ) {
    return word.slice(0, -2);
  }
  if (
    word.endsWith('s') &&
    !word.endsWith('ss') &&
    !word.endsWith('us') &&
    !word.endsWith('is') &&
    !word.endsWith('as')
  ) {
    return word.slice(0, -1);
  }
  return word;
}

export function normalizeFoodQuery(value: string): string {
  const cleaned = normalizeText(value)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\b(near me|nearby|restaurants?|dishes?|food options?|options?)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  const words = cleaned.split(' ');
  const lastIdx = words.length - 1;
  words[lastIdx] = singularizeFoodWord(words[lastIdx]);
  return words.join(' ');
}

export function normalizeCityQuery(value: string): string {
  return normalizeText(value)
    .replace(
      /(?:,\s*|\s+)(?:usa|u\.s\.a\.|us|u\.s\.|united states|canada|uk|u\.k\.|united kingdom|india)$/i,
      '',
    )
    .replace(/[.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCuisineQuery(value: string): string {
  return normalizeText(value)
    .replace(/&/g, ' and ')
    .replace(/\b(restaurants?|cuisine|food)\b/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugSegment(value: string, maxLen: number): string {
  const cleaned = normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return cleaned || 'x';
}

// Deterministic FNV-1a 32-bit hex hash (collision-resistant across city/food/allergen combos)
function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function canonicalProfileFingerprint(profile: ActiveDietaryProfile): string {
  const sortedAllergens = [...profile.allergens].sort().join(',');
  const sortedCustom = [...profile.customAllergens]
    .map((item) => normalizeText(item))
    .filter(Boolean)
    .sort()
    .join(',');
  return `${profile.diet}|df:${profile.dairyFree ? '1' : '0'}|a:${sortedAllergens}|c:${sortedCustom}`;
}

export function buildFoodSearchCacheId(
  foodItem: string,
  city: string,
  profile: ActiveDietaryProfile,
): string {
  const normFood = normalizeFoodQuery(foodItem) || normalizeText(foodItem);
  const normCity = normalizeCityQuery(city) || normalizeText(city);
  const canonical = `food|${normFood}|${normCity}|${canonicalProfileFingerprint(profile)}`;
  return `food_${slugSegment(normFood, 24)}_${slugSegment(normCity, 24)}_${slugSegment(profile.diet, 8)}_${shortHash(canonical)}`.slice(
    0,
    128,
  );
}

export function buildCitySearchCacheId(
  city: string,
  cuisine: string | undefined,
  profile: ActiveDietaryProfile,
): string {
  const normCity = normalizeCityQuery(city) || normalizeText(city);
  const normCuisine = normalizeCuisineQuery(cuisine || '') || normalizeText(cuisine || '');
  const canonical = `city|${normCity}|${normCuisine || 'all'}|${canonicalProfileFingerprint(profile)}`;
  return `city_${slugSegment(normCity, 28)}_${slugSegment(normCuisine || 'all', 20)}_${slugSegment(profile.diet, 8)}_${shortHash(canonical)}`.slice(
    0,
    128,
  );
}

function sanitizeFoodRestaurant(raw: unknown, idx: number): FoodMatchRestaurant | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const restaurantName = String(item.restaurantName || '').trim().slice(0, 160);
  const dishName = String(item.dishName || '').trim().slice(0, 160);
  if (!restaurantName || !dishName) return null;

  const cleaned: FoodMatchRestaurant = {
    id: String(item.id || `food-r-${idx + 1}`).trim().slice(0, 80) || `food-r-${idx + 1}`,
    restaurantName,
    address: String(item.address || '').trim().slice(0, 240),
    cuisine: String(item.cuisine || 'Restaurant').trim().slice(0, 80),
    areaOrDistance: String(item.areaOrDistance || '').trim().slice(0, 80),
    dishName,
    dishDescription: String(item.dishDescription || '').trim().slice(0, 400),
    safetyStatus: item.safetyStatus === 'safe' ? 'safe' : 'modifiable',
    verdictSummary: String(item.verdictSummary || '').trim().slice(0, 400),
    requiredModifications: String(item.requiredModifications || '').trim().slice(0, 400),
    crossContactNote: String(item.crossContactNote || '').trim().slice(0, 320),
  };

  if (typeof item.mapsUrl === 'string' && item.mapsUrl.trim()) {
    cleaned.mapsUrl = item.mapsUrl.trim().slice(0, 500);
  }

  return cleaned;
}

function sanitizeCityHighlight(raw: unknown, idx: number): CityDishHighlight | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const dishName = String(item.dishName || '').trim().slice(0, 140);
  if (!dishName) return null;

  const cleaned: CityDishHighlight = {
    id: String(item.id || `dish-${idx + 1}`).trim().slice(0, 60) || `dish-${idx + 1}`,
    dishName,
    safetyStatus: item.safetyStatus === 'safe' ? 'safe' : 'modifiable',
  };

  if (typeof item.modificationRequired === 'string' && item.modificationRequired.trim()) {
    cleaned.modificationRequired = item.modificationRequired.trim().slice(0, 240);
  }

  return cleaned;
}

function sanitizeCityRestaurant(raw: unknown, idx: number): CityRestaurantRank | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const restaurantName = String(item.restaurantName || '').trim().slice(0, 160);
  if (!restaurantName) return null;

  const readyCount = Math.max(0, Math.min(200, Math.round(Number(item.readyCount) || 0)));
  const tweaksCount = Math.max(0, Math.min(200, Math.round(Number(item.tweaksCount) || 0)));
  const avoidCount = Math.max(0, Math.min(200, Math.round(Number(item.avoidCount) || 0)));
  const safeMainDishCount = Math.max(
    0,
    Math.min(200, Math.round(Number(item.safeMainDishCount) || readyCount + tweaksCount)),
  );
  const modifiableMainDishCount = Math.max(
    0,
    Math.min(200, Math.round(Number(item.modifiableMainDishCount) || tweaksCount)),
  );

  const badgeTier: 'green' | 'yellow' | 'red' =
    item.badgeTier === 'green' || item.badgeTier === 'yellow' || item.badgeTier === 'red'
      ? item.badgeTier
      : safeMainDishCount >= 8
        ? 'green'
        : safeMainDishCount >= 2
          ? 'yellow'
          : 'red';

  const cleaned: CityRestaurantRank = {
    id: String(item.id || `city-r-${idx + 1}`).trim().slice(0, 80) || `city-r-${idx + 1}`,
    restaurantName,
    address: String(item.address || '').trim().slice(0, 240),
    cuisine: String(item.cuisine || 'Restaurant').trim().slice(0, 80),
    readyCount,
    tweaksCount,
    avoidCount,
    safeMainDishCount,
    modifiableMainDishCount,
    badgeTier,
    notes: String(item.notes || '').trim().slice(0, 400),
  };

  if (Array.isArray(item.highlightDishes)) {
    const highlights = item.highlightDishes
      .map((dish, dIdx) => sanitizeCityHighlight(dish, dIdx))
      .filter((dish): dish is CityDishHighlight => dish !== null)
      .slice(0, 8);
    if (highlights.length > 0) {
      cleaned.highlightDishes = highlights;
    }
  }

  if (typeof item.mapsUrl === 'string' && item.mapsUrl.trim()) {
    cleaned.mapsUrl = item.mapsUrl.trim().slice(0, 500);
  }

  return cleaned;
}

export async function getCachedFoodSearch(
  cacheId: string,
): Promise<FoodSearchResponse | null> {
  if (!isValidCacheId(cacheId)) return null;
  const docPath = `${COLLECTION}/${cacheId}`;

  try {
    const snap = await getDoc(doc(db, COLLECTION, cacheId));
    if (!snap.exists()) return null;

    const data = snap.data();
    const expiresAtMs = Number(data.expiresAtMs || 0);
    if (expiresAtMs <= Date.now() || data.mode !== 'food') {
      return null;
    }

    const restaurants = Array.isArray(data.restaurants)
      ? data.restaurants
          .map((item, idx) => sanitizeFoodRestaurant(item, idx))
          .filter((item): item is FoodMatchRestaurant => item !== null)
      : [];

    if (restaurants.length === 0) return null;

    return {
      mode: 'food',
      foodItem: String(data.queryLabel || '').trim(),
      city: String(data.city || '').trim(),
      summary: String(data.summary || '').trim(),
      restaurants,
      groundingLinks: [],
      cacheSource: 'firestore',
      cachedAtMs: toMillis(data.updatedAt) ?? toMillis(data.createdAt),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function getCachedCitySearch(
  cacheId: string,
): Promise<CityExploreResponse | null> {
  if (!isValidCacheId(cacheId)) return null;
  const docPath = `${COLLECTION}/${cacheId}`;

  try {
    const snap = await getDoc(doc(db, COLLECTION, cacheId));
    if (!snap.exists()) return null;

    const data = snap.data();
    const expiresAtMs = Number(data.expiresAtMs || 0);
    if (expiresAtMs <= Date.now() || data.mode !== 'city') {
      return null;
    }

    const restaurants = Array.isArray(data.restaurants)
      ? data.restaurants
          .map((item, idx) => sanitizeCityRestaurant(item, idx))
          .filter((item): item is CityRestaurantRank => item !== null)
      : [];

    if (restaurants.length === 0) return null;

    const cuisine =
      typeof data.cuisine === 'string' && data.cuisine.trim()
        ? data.cuisine.trim()
        : undefined;

    return {
      mode: 'city',
      city: String(data.city || '').trim(),
      cuisine,
      summary: String(data.summary || '').trim(),
      restaurants,
      groundingLinks: [],
      cacheSource: 'firestore',
      cachedAtMs: toMillis(data.updatedAt) ?? toMillis(data.createdAt),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function writeSearchCacheDocument(
  cacheId: string,
  baseFields: Record<string, unknown>,
): Promise<'saved' | 'skipped-auth' | 'skipped-fresh' | 'error'> {
  if (!isValidCacheId(cacheId)) return 'error';
  const user = await ensureAnonymousSession();
  if (!user) return 'skipped-auth';

  const docPath = `${COLLECTION}/${cacheId}`;
  const ref = doc(db, COLLECTION, cacheId);

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...baseFields,
        createdBy: user.uid,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return 'saved';
    }

    const existingData = existingSnap.data();
    const isOwner = existingData.createdBy === user.uid;
    const isExpired = Number(existingData.expiresAtMs || 0) <= Date.now();
    const isAdmin = isAdminUser(user);
    if (isAdmin || isOwner || isExpired) {
      await updateDoc(ref, {
        ...baseFields,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      return 'saved';
    }

    return 'skipped-fresh';
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.WRITE, docPath);
      } catch {
        return 'error';
      }
    }
    return 'error';
  }
}

export async function saveCachedFoodSearch(
  cacheId: string,
  result: FoodSearchResponse,
  profile: ActiveDietaryProfile,
): Promise<'saved' | 'skipped-auth' | 'skipped-fresh' | 'error'> {
  const restaurants = result.restaurants
    .map((item, idx) => sanitizeFoodRestaurant(item, idx))
    .filter((item): item is FoodMatchRestaurant => item !== null)
    .slice(0, 30);

  if (restaurants.length === 0) return 'error';

  const queryLabel = (result.foodItem || 'Food Search').trim().slice(0, 160);
  const city = (result.city || 'Local Area').trim().slice(0, 120);
  const summary = (
    result.summary || `Dietary-screened ${queryLabel} options in ${city}.`
  )
    .trim()
    .slice(0, 600);

  const baseFields: Record<string, unknown> = {
    mode: 'food',
    queryLabel,
    city,
    diet: profile.diet,
    dairyFree: Boolean(profile.dairyFree),
    summary,
    restaurants,
    expiresAtMs: Math.floor(Date.now() + SEARCH_CACHE_TTL_MS),
  };

  return writeSearchCacheDocument(cacheId, baseFields);
}

export async function saveCachedCitySearch(
  cacheId: string,
  result: CityExploreResponse,
  profile: ActiveDietaryProfile,
): Promise<'saved' | 'skipped-auth' | 'skipped-fresh' | 'error'> {
  const restaurants = result.restaurants
    .map((item, idx) => sanitizeCityRestaurant(item, idx))
    .filter((item): item is CityRestaurantRank => item !== null)
    .slice(0, 30);

  if (restaurants.length === 0) return 'error';

  const city = (result.city || 'Local Area').trim().slice(0, 120);
  const trimmedCuisine = (result.cuisine || '').trim().slice(0, 80);
  const queryLabel = (trimmedCuisine ? `${trimmedCuisine} in ${city}` : city)
    .trim()
    .slice(0, 160);
  const summary = (
    result.summary || `Dietary-screened restaurants in ${city}.`
  )
    .trim()
    .slice(0, 600);

  const baseFields: Record<string, unknown> = {
    mode: 'city',
    queryLabel,
    city,
    diet: profile.diet,
    dairyFree: Boolean(profile.dairyFree),
    summary,
    restaurants,
    expiresAtMs: Math.floor(Date.now() + SEARCH_CACHE_TTL_MS),
  };

  if (trimmedCuisine) {
    baseFields.cuisine = trimmedCuisine;
  }

  return writeSearchCacheDocument(cacheId, baseFields);
}
