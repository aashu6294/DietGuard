import type {
  AllergenId,
  CachedRestaurantMenu,
  DietaryProfile,
  DietType,
  GroundingLink,
  IngredientFlagKey,
  MenuDishItem,
  RestaurantSearchResponse,
  TaggedMenuDish,
} from '../types.ts';

export const INGREDIENT_FLAG_KEYS: readonly IngredientFlagKey[] = [
  'meatOrPoultry',
  'fishOrSeafood',
  'eggs',
  'dairy',
  'animalRennetOrGelatin',
  'alliums',
  'alcoholOrWineVinegar',
  'rootVegetables',
  'honeyOrFigs',
  'peanuts',
  'treeNuts',
  'soy',
  'wheatOrGluten',
  'sesame',
] as const;

export const INGREDIENT_FLAG_LABELS: Record<IngredientFlagKey, string> = {
  meatOrPoultry: 'Meat / Poultry / Animal Broth',
  fishOrSeafood: 'Fish / Seafood / Fish Sauce',
  eggs: 'Eggs / Egg Mayo / Egg Pasta',
  dairy: 'Dairy (Milk, Butter, Ghee, Cheese, Cream)',
  animalRennetOrGelatin: 'Animal Rennet Cheese / Gelatin',
  alliums: 'Onion / Garlic / Alliums',
  alcoholOrWineVinegar: 'Alcohol / Cooking Wine / Wine Vinegar',
  rootVegetables: 'Root Vegetables (Potato, Carrot, Ginger, Beet)',
  honeyOrFigs: 'Honey / Figs',
  peanuts: 'Peanuts',
  treeNuts: 'Tree Nuts (Almonds, Cashews, Pine Nuts, etc.)',
  soy: 'Soy / Soy Sauce / Tofu',
  wheatOrGluten: 'Wheat / Gluten',
  sesame: 'Sesame / Tahini',
};

const DEFAULT_MODIFICATION_HINTS: Record<IngredientFlagKey, string> = {
  meatOrPoultry: 'Request prepared strictly meat-free with vegetable broth only',
  fishOrSeafood: 'Request no fish sauce, oyster sauce, or seafood garnish',
  eggs: 'Request prepared without egg, mayo, or egg wash',
  dairy: 'Request no butter, ghee, cream, or cheese (use oil instead)',
  animalRennetOrGelatin: 'Omit Parmesan/aged cheese or verify vegetarian microbial rennet',
  alliums: 'Request freshly prepared with no onion, garlic, shallots, or scallions',
  alcoholOrWineVinegar: 'Request prepared without cooking wine, mirin, or wine vinegar',
  rootVegetables: 'Request prepared without potato, carrot, ginger, or root vegetables',
  honeyOrFigs: 'Request no honey or fig glaze/sweetener',
  peanuts: 'Request no peanuts or peanut garnish/sauce',
  treeNuts: 'Request no tree nuts (omit pine nuts, cashews, almonds, or nut garnish)',
  soy: 'Request no soy sauce, tofu, or soy-based seasonings',
  wheatOrGluten: 'Request gluten-free pasta/bread/wrap or omit wheat croutons/breading',
  sesame: 'Request no sesame seeds, sesame oil, or tahini',
};

const ALLERGEN_TO_FLAG: Record<AllergenId, IngredientFlagKey> = {
  peanuts: 'peanuts',
  'tree-nuts': 'treeNuts',
  soy: 'soy',
  'wheat-gluten': 'wheatOrGluten',
  sesame: 'sesame',
};

export function createEmptyContainsFlags(): Record<IngredientFlagKey, boolean> {
  return {
    meatOrPoultry: false,
    fishOrSeafood: false,
    eggs: false,
    dairy: false,
    animalRennetOrGelatin: false,
    alliums: false,
    alcoholOrWineVinegar: false,
    rootVegetables: false,
    honeyOrFigs: false,
    peanuts: false,
    treeNuts: false,
    soy: false,
    wheatOrGluten: false,
    sesame: false,
  };
}

function slugPart(raw: string, maxLen: number): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
}

function sanitizePlaceId(placeId: string): string {
  return placeId.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 110);
}

function extractCityToken(cityOrAddress?: string): string {
  if (!cityOrAddress?.trim()) return '';
  const cleaned = cityOrAddress.trim();
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 3) {
    const lastUpper = parts[parts.length - 1].toUpperCase();
    const hasCountrySuffix =
      lastUpper === 'USA' ||
      lastUpper === 'US' ||
      lastUpper === 'UNITED STATES' ||
      lastUpper === 'CANADA' ||
      lastUpper === 'UK' ||
      lastUpper === 'UNITED KINGDOM' ||
      lastUpper === 'INDIA';
    const trimmedParts = hasCountrySuffix ? parts.slice(0, -1) : parts;
    if (trimmedParts.length >= 2) {
      const cityPart = trimmedParts[trimmedParts.length - 2];
      const statePart = trimmedParts[trimmedParts.length - 1]
        .replace(/\b\d{4,6}(?:-\d{4})?\b/g, '')
        .trim();
      const combined = `${cityPart} ${statePart}`.trim();
      const slugged = slugPart(combined, 42);
      if (slugged) return slugged;
    }
  }

  return slugPart(cleaned.replace(/\b\d{4,6}(?:-\d{4})?\b/g, ''), 42);
}

export function buildMenuCacheId(
  restaurantName: string,
  cityOrAddress?: string,
  placeId?: string,
): string {
  if (placeId?.trim()) {
    const safePlace = sanitizePlaceId(placeId.trim());
    if (safePlace.length >= 4) {
      return `v2-pl-${safePlace}`;
    }
  }
  const nameSlug = slugPart(restaurantName, 64) || 'restaurant';
  const areaSlug = extractCityToken(cityOrAddress);
  const combined = areaSlug ? `v2-rm-${nameSlug}-${areaSlug}` : `v2-rm-${nameSlug}`;
  return combined.slice(0, 120).replace(/-+$/g, '') || 'v2-rm-restaurant';
}

export function buildCandidateMenuIds(
  restaurantName: string,
  cityOrAddress?: string,
  placeId?: string,
): string[] {
  const candidates: string[] = [];
  const add = (id: string) => {
    if (id && /^[a-zA-Z0-9_\-]{1,128}$/.test(id) && !candidates.includes(id)) {
      candidates.push(id);
    }
  };

  const normalizedName = restaurantName
    .trim()
    .replace(/&/g, ' and ')
    .replace(/^the\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (placeId?.trim()) {
    add(buildMenuCacheId(restaurantName, undefined, placeId));
  }
  if (cityOrAddress?.trim()) {
    add(buildMenuCacheId(restaurantName, cityOrAddress));
    if (normalizedName && normalizedName.toLowerCase() !== restaurantName.trim().toLowerCase()) {
      add(buildMenuCacheId(normalizedName, cityOrAddress));
    }
    // Also check raw slug of cityOrAddress in case user entered "Edison, NJ" vs full street address
    const rawAreaSlug = slugPart(cityOrAddress, 42);
    const nameSlug = slugPart(restaurantName, 64);
    if (nameSlug && rawAreaSlug) {
      add(`v2-rm-${nameSlug}-${rawAreaSlug}`.slice(0, 120).replace(/-+$/g, ''));
    }
  }
  add(buildMenuCacheId(restaurantName));
  if (normalizedName && normalizedName.toLowerCase() !== restaurantName.trim().toLowerCase()) {
    add(buildMenuCacheId(normalizedName));
  }
  return candidates;
}

export function getBlockedFlagsForProfile(
  profile: DietaryProfile & { diet: DietType },
): IngredientFlagKey[] {
  const blocked = new Set<IngredientFlagKey>([
    'meatOrPoultry',
    'fishOrSeafood',
    'animalRennetOrGelatin',
  ]);

  if (
    profile.diet === 'lacto-vegetarian' ||
    profile.diet === 'swaminarayan' ||
    profile.diet === 'jain'
  ) {
    blocked.add('eggs');
  }

  if (profile.diet === 'swaminarayan' || profile.diet === 'jain') {
    blocked.add('alliums');
    blocked.add('alcoholOrWineVinegar');
  }

  if (profile.diet === 'jain') {
    blocked.add('rootVegetables');
    blocked.add('honeyOrFigs');
  }

  if (profile.dairyFree) {
    blocked.add('dairy');
  }

  for (const allergen of profile.allergens || []) {
    const mapped = ALLERGEN_TO_FLAG[allergen];
    if (mapped) blocked.add(mapped);
  }

  return Array.from(blocked);
}

function findMatchedCustomAllergens(
  dish: TaggedMenuDish,
  customAllergens: string[],
): string[] {
  const cleaned = customAllergens
    .map((item) => item.trim())
    .filter((item) => item.length >= 2);
  if (cleaned.length === 0) return [];

  const haystack = [
    dish.dishName,
    dish.description,
    dish.notes,
    ...(dish.ingredients || []),
  ]
    .join(' ')
    .toLowerCase();

  return cleaned.filter((term) => {
    const normalized = term.toLowerCase();
    return haystack.includes(normalized);
  });
}

function sanitizeDishItemId(prefix: string, name: string, idx: number): string {
  const slug = slugPart(name, 32) || 'dish';
  return `${prefix}-${slug}-${idx}`;
}

export function normalizeTaggedDishes(rawDishes: unknown): TaggedMenuDish[] {
  if (!Array.isArray(rawDishes)) return [];
  const validFlagSet = new Set<string>(INGREDIENT_FLAG_KEYS);

  return rawDishes
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .slice(0, 80)
    .map((d) => {
      const contains = createEmptyContainsFlags();
      if (Array.isArray(d.contains)) {
        for (const entry of d.contains) {
          if (typeof entry === 'string' && validFlagSet.has(entry)) {
            contains[entry as IngredientFlagKey] = true;
          }
        }
      } else if (d.contains && typeof d.contains === 'object') {
        const rawContains = d.contains as Record<string, unknown>;
        for (const key of INGREDIENT_FLAG_KEYS) {
          contains[key] = Boolean(rawContains[key]);
        }
      }

      const modifiableFlags: IngredientFlagKey[] = Array.isArray(d.modifiableFlags)
        ? d.modifiableFlags
            .filter(
              (f): f is IngredientFlagKey =>
                typeof f === 'string' && validFlagSet.has(f) && contains[f as IngredientFlagKey],
            )
            .slice(0, 14)
        : [];

      const modificationTips: Partial<Record<IngredientFlagKey, string>> = {};
      if (d.modificationTips && typeof d.modificationTips === 'object') {
        const rawTips = d.modificationTips as Record<string, unknown>;
        for (const key of modifiableFlags) {
          const val = rawTips[key];
          if (typeof val === 'string' && val.trim()) {
            modificationTips[key] = val.trim().slice(0, 180);
          }
        }
      }

      const ingredients = Array.isArray(d.ingredients)
        ? d.ingredients
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim().slice(0, 60))
            .slice(0, 20)
        : [];

      return {
        dishName: String(d.dishName || 'Menu Dish').trim().slice(0, 120),
        category: String(d.category || 'Dish').trim().slice(0, 40),
        description: String(d.description || '').trim().slice(0, 260),
        ingredients,
        contains,
        modifiableFlags,
        modificationTips,
        notes: String(d.notes || '').trim().slice(0, 220),
      };
    })
    .filter((d) => d.dishName.length > 0);
}

function normalizeDishMergeKey(dishName: string): string {
  return dishName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function mergeTaggedDishes(
  existingDishes: TaggedMenuDish[],
  incomingDishes: TaggedMenuDish[],
  maxDishes = 80,
): { dishes: TaggedMenuDish[]; addedCount: number } {
  const merged: TaggedMenuDish[] = [];
  const keyToIndex = new Map<string, number>();

  for (const dish of existingDishes) {
    const key = normalizeDishMergeKey(dish.dishName);
    if (!key || keyToIndex.has(key)) continue;
    keyToIndex.set(key, merged.length);
    merged.push(dish);
    if (merged.length >= maxDishes) break;
  }

  let addedCount = 0;
  for (const dish of incomingDishes) {
    const key = normalizeDishMergeKey(dish.dishName);
    if (!key) continue;
    const existingIdx = keyToIndex.get(key);
    if (existingIdx !== undefined) {
      // Keep the richer description/ingredient detail without shrinking dish count
      const prev = merged[existingIdx];
      if (
        (dish.description.length > prev.description.length ||
          dish.ingredients.length > prev.ingredients.length) &&
        dish.dishName.length > 0
      ) {
        merged[existingIdx] = dish;
      }
      continue;
    }
    if (merged.length < maxDishes) {
      keyToIndex.set(key, merged.length);
      merged.push(dish);
      addedCount += 1;
    }
  }

  return { dishes: merged, addedCount };
}

export function evaluateTaggedMenu(
  menu: CachedRestaurantMenu,
  profile: DietaryProfile & { diet: DietType },
  groundingLinks: GroundingLink[] = [],
  cacheSource: 'firestore' | 'live' | 'camera' = 'live',
): RestaurantSearchResponse {
  const blockedFlags = getBlockedFlagsForProfile(profile);
  const blockedSet = new Set<IngredientFlagKey>(blockedFlags);

  const readyToOrder: MenuDishItem[] = [];
  const orderWithTweaks: MenuDishItem[] = [];
  const doNotOrder: MenuDishItem[] = [];

  menu.dishes.forEach((dish, idx) => {
    const violatedFlags = blockedFlags.filter((flag) => dish.contains[flag]);
    const customHits = findMatchedCustomAllergens(dish, profile.customAllergens || []);

    if (violatedFlags.length === 0 && customHits.length === 0) {
      readyToOrder.push({
        id: sanitizeDishItemId('ready', dish.dishName, idx),
        dishName: dish.dishName,
        category: dish.category || 'Dish',
        description: dish.description || '',
        status: 'ready',
        explanation:
          dish.notes ||
          'No blocked ingredients detected for your active diet and allergen profile.',
      });
      return;
    }

    const modifiableSet = new Set<IngredientFlagKey>(dish.modifiableFlags || []);
    const unmodifiableFlags = violatedFlags.filter((flag) => !modifiableSet.has(flag));

    if (unmodifiableFlags.length === 0 && customHits.length === 0) {
      const tweaks = Array.from(
        new Set(
          violatedFlags.map(
            (flag) => dish.modificationTips?.[flag] || DEFAULT_MODIFICATION_HINTS[flag],
          ),
        ),
      );
      const triggerLabels = violatedFlags.map((flag) => INGREDIENT_FLAG_LABELS[flag]);

      orderWithTweaks.push({
        id: sanitizeDishItemId('tweak', dish.dishName, idx),
        dishName: dish.dishName,
        category: dish.category || 'Dish',
        description: dish.description || '',
        status: 'tweaks',
        modificationRequired: tweaks.join('; '),
        explanation:
          dish.notes ||
          `Contains ${triggerLabels.join(', ')} in standard prep, which can be omitted or adapted on request.`,
      });
      return;
    }

    const blockingLabels = [
      ...unmodifiableFlags.map((flag) => INGREDIENT_FLAG_LABELS[flag]),
      ...violatedFlags
        .filter((flag) => modifiableSet.has(flag))
        .map((flag) => `${INGREDIENT_FLAG_LABELS[flag]} (modifiable)`),
      ...customHits.map((term) => `Custom allergen: ${term}`),
    ];

    // Guarantee blockedSet was used consistently
    const primaryBlockers = unmodifiableFlags
      .filter((flag) => blockedSet.has(flag))
      .map((flag) => INGREDIENT_FLAG_LABELS[flag]);

    doNotOrder.push({
      id: sanitizeDishItemId('avoid', dish.dishName, idx),
      dishName: dish.dishName,
      category: dish.category || 'Dish',
      description: dish.description || '',
      status: 'avoid',
      blockingIngredients: blockingLabels,
      explanation:
        dish.notes ||
        `Core recipe includes ${
          [...primaryBlockers, ...customHits].join(', ') || 'blocked ingredients'
        } that cannot reliably be removed.`,
    });
  });

  const resolvedLinks: GroundingLink[] =
    groundingLinks.length > 0
      ? groundingLinks
      : menu.mapsUrl
        ? [
            {
              title: `${menu.restaurantName} — Google Maps`,
              uri: menu.mapsUrl,
              source: 'maps',
            },
          ]
        : [];

  return {
    mode: 'restaurant',
    restaurant: {
      name: menu.restaurantName,
      address: menu.address,
      cuisine: menu.cuisine,
      overview: menu.overview,
      mapsUrl: menu.mapsUrl,
    },
    readyToOrder,
    orderWithTweaks,
    doNotOrder,
    groundingLinks: resolvedLinks,
    taggedMenu: menu,
    cacheSource,
    cachedAtMs: menu.updatedAtMs,
    menuSource: menu.menuSource ?? (cacheSource === 'camera' ? 'camera' : 'web'),
  };
}
