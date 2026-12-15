export type DietType = 'lacto-ovo-vegetarian' | 'lacto-vegetarian' | 'swaminarayan' | 'jain';

export type AllergenId =
  | 'peanuts'
  | 'tree-nuts'
  | 'soy'
  | 'wheat-gluten'
  | 'sesame';

export type SearchMode = 'food' | 'restaurant' | 'city' | 'scan';

export interface DietaryProfile {
  diet: DietType | null;
  allergens: AllergenId[];
  dairyFree: boolean;
  customAllergens: string[];
}

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

export interface AreaContext {
  label: string;
  latLng?: LatLngPoint;
  source: 'auto' | 'gps' | 'manual' | 'fallback';
}

export interface SelectedBranch {
  name: string;
  formattedAddress: string;
  latLng?: LatLngPoint;
  placeId?: string;
}

export interface GroundingLink {
  title: string;
  uri: string;
  source: 'maps' | 'web';
  snippet?: string;
}

export interface FoodMatchRestaurant {
  id: string;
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
  mapsUrl?: string;
  googleRating?: number;
  googleReviewCount?: number;
}

export interface FoodSearchResponse {
  mode: 'food';
  foodItem: string;
  city: string;
  summary: string;
  restaurants: FoodMatchRestaurant[];
  groundingLinks: GroundingLink[];
  cacheSource?: 'firestore' | 'live';
  cachedAtMs?: number;
}

export interface MenuDishItem {
  id: string;
  dishName: string;
  category: string;
  description: string;
  status: 'ready' | 'tweaks' | 'avoid';
  modificationRequired?: string;
  blockingIngredients?: string[];
  explanation: string;
}

export type IngredientFlagKey =
  | 'meatOrPoultry'
  | 'fishOrSeafood'
  | 'eggs'
  | 'dairy'
  | 'animalRennetOrGelatin'
  | 'alliums'
  | 'alcoholOrWineVinegar'
  | 'rootVegetables'
  | 'honeyOrFigs'
  | 'peanuts'
  | 'treeNuts'
  | 'soy'
  | 'wheatOrGluten'
  | 'sesame';

export interface TaggedMenuDish {
  dishName: string;
  category: string;
  description: string;
  ingredients: string[];
  contains: Record<IngredientFlagKey, boolean>;
  modifiableFlags: IngredientFlagKey[];
  modificationTips: Partial<Record<IngredientFlagKey, string>>;
  notes: string;
}

export interface CachedRestaurantMenu {
  menuId: string;
  restaurantName: string;
  address: string;
  cuisine: string;
  overview: string;
  placeId?: string;
  mapsUrl?: string;
  menuSource?: 'web' | 'camera';
  dishes: TaggedMenuDish[];
  expiresAtMs: number;
  updatedAtMs?: number;
  createdBy?: string;
}

export interface RestaurantSearchResponse {
  mode: 'restaurant';
  restaurant: {
    name: string;
    address: string;
    cuisine: string;
    overview: string;
    mapsUrl?: string;
  };
  readyToOrder: MenuDishItem[];
  orderWithTweaks: MenuDishItem[];
  doNotOrder: MenuDishItem[];
  groundingLinks: GroundingLink[];
  taggedMenu?: CachedRestaurantMenu;
  cacheSource?: 'firestore' | 'live' | 'camera';
  cachedAtMs?: number;
  menuSource?: 'web' | 'camera';
}

export interface MenuScanApiResponse {
  result: RestaurantSearchResponse;
  detectedRestaurantName: string;
  detectedAddress: string;
  detectedCuisine: string;
  restaurantNameConfidence: 'high' | 'medium' | 'low';
  extractedDishCount: number;
}

export interface CityDishHighlight {
  id: string;
  dishName: string;
  safetyStatus: 'safe' | 'modifiable';
  modificationRequired?: string;
}

export interface CityRestaurantRank {
  id: string;
  restaurantName: string;
  address: string;
  cuisine: string;
  readyCount: number;
  tweaksCount: number;
  avoidCount: number;
  safeMainDishCount: number;
  modifiableMainDishCount: number;
  badgeTier: 'green' | 'yellow' | 'red';
  notes: string;
  highlightDishes?: CityDishHighlight[];
  mapsUrl?: string;
  googleRating?: number;
  googleReviewCount?: number;
}

export interface CityExploreResponse {
  mode: 'city';
  city: string;
  cuisine?: string;
  summary: string;
  restaurants: CityRestaurantRank[];
  groundingLinks: GroundingLink[];
  cacheSource?: 'firestore' | 'live';
  cachedAtMs?: number;
}

export interface SelectedDish {
  id: string;
  restaurantName: string;
  restaurantAddress: string;
  dishName: string;
  safetyStatus: 'safe' | 'modifiable';
  modificationNote: string;
}

export interface SavedRestaurant {
  id: string;
  restaurantName: string;
  address: string;
  cuisine: string;
  city: string;
  placeId?: string;
  mapsUrl?: string;
  notes?: string;
  savedAtMs: number;
}

export interface SavedDish {
  id: string;
  restaurantName: string;
  restaurantAddress: string;
  city: string;
  dishName: string;
  safetyStatus: 'safe' | 'modifiable';
  modificationNote: string;
  placeId?: string;
  savedAtMs: number;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  savedCount: number;
  savedDishCount: number;
  createdAtMs: number;
  lastSeenAtMs: number;
}

export interface AdminUserInsight extends UserProfileRecord {
  savedRestaurants: SavedRestaurant[];
  savedDishes: SavedDish[];
  savesLoaded: boolean;
}

export interface TopSavedRestaurantStat {
  key: string;
  restaurantName: string;
  cuisine: string;
  city: string;
  address: string;
  mapsUrl?: string;
  saveCount: number;
}

export interface AdminInsightsSummary {
  users: AdminUserInsight[];
  topRestaurants: TopSavedRestaurantStat[];
  totalUsers: number;
  totalCloudSaves: number;
  totalCloudSavedDishes: number;
  uniqueRestaurants: number;
}

export interface SearchLogEntry {
  id: string;
  actorUid: string;
  isGuest: boolean;
  userEmail?: string;
  userName?: string;
  mode: SearchMode;
  queryText: string;
  city: string;
  diet: DietType;
  dairyFree: boolean;
  allergenCount: number;
  allergenSummary: string;
  source: 'live' | 'firestore';
  resultCount?: number;
  createdAtMs: number;
}

export interface AdminSearchActivitySummary {
  logs: SearchLogEntry[];
  totalLogs: number;
  cacheHits: number;
  liveCalls: number;
  guestSearches: number;
  signedInSearches: number;
  menuAuditCount: number;
  menuCapHits: number;
  avgMenuDishes: number | null;
  hasMore: boolean;
  nextCursorId?: string;
  modeCounts: Record<SearchMode, number>;
  dietCounts: Record<DietType, number>;
  topCities: { city: string; count: number }[];
}

export type FeedbackCategory = 'ingredient-issue' | 'feature-idea' | 'general';

export type FeedbackEntryPoint = 'results' | 'header';

export interface FeedbackContextPayload {
  summary: string;
  mode?: SearchMode;
  diet?: DietType;
}

export interface UserFeedbackEntry {
  id: string;
  actorUid: string;
  isGuest: boolean;
  userEmail?: string;
  userName?: string;
  contactEmail?: string;
  category: FeedbackCategory;
  message: string;
  entryPoint: FeedbackEntryPoint;
  contextSummary?: string;
  contextMode?: SearchMode;
  contextDiet?: DietType;
  createdAtMs: number;
}

export interface AdminFeedbackSummary {
  items: UserFeedbackEntry[];
  totalCount: number;
  categoryCounts: Record<FeedbackCategory, number>;
}

export interface DietRuleDefinition {
  id: DietType;
  label: string;
  tableSummary: string;
  shortDescription: string;
  allowedHighlights: string[];
  blockedHighlights: string[];
}

export const DIET_DEFINITIONS: Record<DietType, DietRuleDefinition> = {
  'lacto-ovo-vegetarian': {
    id: 'lacto-ovo-vegetarian',
    label: 'Lacto-Ovo Vegetarian',
    tableSummary: 'Dairy & eggs OK · No meat/fish',
    shortDescription: 'Dairy & eggs permitted (unless Dairy-Free toggled). Zero meat, fish, animal broths, or animal rennet.',
    allowedHighlights: ['Eggs (omelets, mayonnaise, aioli, egg wash, fresh egg pasta)', 'Milk, paneer, ghee, yogurt & microbial-rennet cheeses', 'All vegetables, grains, legumes & herbs'],
    blockedHighlights: ['Meat, poultry, fish & seafood (fish/oyster sauce, shrimp paste)', 'Lard, gelatin, chicken/beef/pork/fish broths', 'Animal-rennet cheeses (Parmigiano, Pecorino, Gorgonzola unless veg-rennet)'],
  },
  'lacto-vegetarian': {
    id: 'lacto-vegetarian',
    label: 'Lacto-Vegetarian',
    tableSummary: 'Dairy OK · No eggs/meat/fish',
    shortDescription: 'Dairy permitted (unless Dairy-Free toggled). Zero meat, fish, eggs, animal broths, or animal rennet.',
    allowedHighlights: ['Milk, paneer, ghee, yogurt & microbial-rennet cheeses', 'All vegetables, grains, legumes & herbs'],
    blockedHighlights: ['Meat, poultry, fish & seafood', 'Eggs (mayonnaise, aioli, egg wash, fresh egg pasta)', 'Lard, gelatin, chicken/beef/fish broths', 'Animal-rennet cheeses (Parmigiano, Pecorino, Gorgonzola unless veg-rennet)'],
  },
  swaminarayan: {
    id: 'swaminarayan',
    label: 'Swaminarayan',
    tableSummary: 'No onion, garlic, egg, or alcohol',
    shortDescription: 'All Lacto-Vegetarian rules plus zero onion, garlic, alliums, or alcohol/wine vinegar. Potatoes & carrots allowed.',
    allowedHighlights: ['Potatoes, sweet potatoes, carrots, beets & ginger', 'Dairy (unless Dairy-Free), grains, spices & asafoetida (hing)'],
    blockedHighlights: ['All Lacto-Vegetarian blocked items', 'Onion, garlic, shallots, leeks, scallions & chives (including powders/pastes)', 'Alcohol, cooking wine, mirin & wine vinegars'],
  },
  jain: {
    id: 'jain',
    label: 'Jain',
    tableSummary: 'No onion/garlic, root veg, or honey',
    shortDescription: 'All Swaminarayan rules plus zero root/underground vegetables, potato starch, honey, or figs.',
    allowedHighlights: ['Above-ground vegetables, leafy greens, lentils, beans & rice', 'Dairy (unless Dairy-Free), dry spices (cumin, coriander, chili)'],
    blockedHighlights: ['All Swaminarayan & Lacto-Vegetarian blocked items', 'All root vegetables: potato, carrot, beet, radish, ginger, turmeric root, potato starch', 'Honey & figs'],
  },
};

export const ALLERGEN_OPTIONS: { id: AllergenId; label: string }[] = [
  { id: 'peanuts', label: 'Peanuts' },
  { id: 'tree-nuts', label: 'Tree Nuts' },
  { id: 'soy', label: 'Soy' },
  { id: 'wheat-gluten', label: 'Wheat / Gluten' },
  { id: 'sesame', label: 'Sesame' },
];
