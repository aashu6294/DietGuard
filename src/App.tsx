import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AlertCircle, Bookmark, RefreshCw, X } from 'lucide-react';
import { AdminInsightsModal } from './components/AdminInsightsModal';
import { BranchAutocompleteField } from './components/BranchAutocompleteField';
import { DietaryRulesModal } from './components/DietaryRulesModal';
import { DietProfileBar } from './components/DietProfileBar';
import { FeedbackModal } from './components/FeedbackModal';
import {
  LEGAL_PAGE_PATHS,
  LEGAL_PAGE_TITLES,
  LegalSupportPages,
  resolveLegalPageFromPath,
  type LegalPageId,
} from './components/LegalSupportPages';
import {
  ResultViews,
  type SaveDishCandidate,
  type SaveRestaurantCandidate,
} from './components/ResultViews';
import { SafetyAcknowledgmentModal } from './components/SafetyAcknowledgmentModal';
import { SavedRestaurantsDrawer } from './components/SavedRestaurantsDrawer';
import {
  ScanConfirmBar,
  type PendingScanConfirmation,
} from './components/ScanConfirmBar';
import { SearchWorkspace } from './components/SearchWorkspace';
import { TopNavHeader } from './components/TopNavHeader';
import { WelcomeSyncModal } from './components/WelcomeSyncModal';
import {
  buildCandidateMenuIds,
  buildMenuCacheId,
  evaluateTaggedMenu,
} from './lib/dietEvaluator';
import {
  areAllergenPrefsEqual,
  fetchCloudAllergenPrefs,
  loadLocalAllergenPrefs,
  mergeAllergenPrefs,
  sanitizeAllergenPrefs,
  saveLocalAllergenPrefs,
  type SavedAllergenPrefs,
} from './lib/dietaryPrefs';
import {
  auth,
  ensureAnonymousSession,
  isAdminUser,
  isVerifiedGoogleUser,
  signInWithGoogle,
  signOutToGuest,
} from './lib/firebase';
import type { PreparedMenuPhoto } from './lib/imageCompression';
import {
  getCachedRestaurantMenu,
  saveCachedRestaurantMenu,
  saveOrMergeScannedMenu,
} from './lib/menuCache';
import {
  deleteCloudSavedDish,
  loadLocalSavedDishes,
  mergeLocalAndCloudSavedDishes,
  saveLocalSavedDishes,
  upsertCloudSavedDish,
} from './lib/savedDishes';
import {
  deleteCloudSavedRestaurant,
  loadLocalSavedRestaurants,
  mergeLocalAndCloudSaved,
  saveLocalSavedRestaurants,
  upsertCloudSavedRestaurant,
} from './lib/savedRestaurants';
import {
  buildCitySearchCacheId,
  buildFoodSearchCacheId,
  getCachedCitySearch,
  getCachedFoodSearch,
  saveCachedCitySearch,
  saveCachedFoodSearch,
} from './lib/searchResultCache';
import { logSearchActivity } from './lib/searchLogs';
import { upsertUserProfile } from './lib/userProfiles';
import {
  DIET_DEFINITIONS,
  type AreaContext,
  type CachedRestaurantMenu,
  type CityExploreResponse,
  type CityRestaurantRank,
  type DietaryProfile,
  type FeedbackContextPayload,
  type FeedbackEntryPoint,
  type FoodMatchRestaurant,
  type FoodSearchResponse,
  type GroundingLink,
  type LatLngPoint,
  type MenuScanApiResponse,
  type RestaurantSearchResponse,
  type SavedDish,
  type SavedRestaurant,
  type SearchMode,
  type SelectedBranch,
  type TaggedMenuDish,
} from './types';

type AnySearchResult =
  | FoodSearchResponse
  | RestaurantSearchResponse
  | CityExploreResponse;

const MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

const DEFAULT_DOCUMENT_TITLE =
  'DietGuard — Verified Dietary & Allergen Restaurant Finder';

const WELCOME_MODAL_KEY = 'dietguard_welcome_modal_dismissed_v1';
const FIRST_SAVE_PROMPT_KEY = 'dietguard_first_save_prompt_seen_v1';
const SAFETY_ACK_KEY = 'dietguard_safety_acknowledged_v1';

function readStorageFlag(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeStorageFlag(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // Ignore storage write issues
  }
}

function isTransientNetworkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /load failed|failed to fetch|networkerror|network connection was lost|load cancelled|unexpected end of json/i.test(
    msg,
  );
}

function formatSearchErrorMessage(error: unknown, fallback: string): string {
  if (isTransientNetworkError(error)) {
    return 'Your connection was interrupted while loading results (common on mobile if you switch apps or signal dips). Keep this screen open and tap Retry.';
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

async function fetchJsonResilient(
  input: RequestInfo | URL,
  init: RequestInit,
): Promise<{ response: Response; rawText: string }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(input, init);
      if (
        attempt === 0 &&
        (response.status === 502 || response.status === 503 || response.status === 504)
      ) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      const rawText = await response.text();
      return { response, rawText };
    } catch (err) {
      lastError = err;
      if (attempt === 0 && isTransientNetworkError(err)) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function safeParseJson<T>(rawText: string): T | null {
  try {
    return JSON.parse(rawText) as T;
  } catch {
    return null;
  }
}

async function fetchSearchStreamResilient<TResult extends AnySearchResult>(
  endpoint: string,
  bodyPayload: Record<string, unknown>,
  initialSession: { user: User | null; token: string },
  onEvent: (event: string, data: Record<string, unknown>) => void,
): Promise<TResult> {
  let activeToken = initialSession.token;
  let refreshedAuth = false;
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let receivedAnyEvent = false;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'X-DietGuard-Client': 'web-v1',
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({ ...bodyPayload, stream: true }),
      });

      if (response.status === 401 && !refreshedAuth && initialSession.user) {
        refreshedAuth = true;
        activeToken = await initialSession.user.getIdToken(true);
        attempt -= 1;
        continue;
      }

      if (
        attempt === 0 &&
        (response.status === 502 || response.status === 503 || response.status === 504)
      ) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
        const rawText = await response.text();
        const parsed = safeParseJson<TResult & { error?: string }>(rawText);
        if (!response.ok || !parsed) {
          throw new Error(
            parsed?.error || 'Search request could not be completed. Please try again.',
          );
        }
        return parsed;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalPayload: TResult | null = null;

      const processBlock = (block: string) => {
        const lines = block.split('\n');
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) return;
        const parsedData = safeParseJson<Record<string, unknown>>(dataLines.join('\n'));
        if (!parsedData) return;

        receivedAnyEvent = true;
        if (eventName === 'error') {
          throw new Error(
            typeof parsedData.error === 'string' && parsedData.error.trim()
              ? parsedData.error
              : 'Search request could not be completed. Please try again.',
          );
        }
        if (eventName === 'done' && parsedData.payload) {
          finalPayload = parsedData.payload as TResult;
          return;
        }
        onEvent(eventName, parsedData);
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          if (block) {
            processBlock(block);
          }
          boundary = buffer.indexOf('\n\n');
        }
      }

      const tail = (buffer + decoder.decode()).replace(/\r\n/g, '\n').trim();
      if (tail) {
        processBlock(tail);
      }

      if (!finalPayload) {
        throw new Error('Search stream ended before completing. Please try again.');
      }
      return finalPayload;
    } catch (err) {
      lastError = err;
      if (attempt === 0 && !receivedAnyEvent && isTransientNetworkError(err)) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

export default function App() {
  const [profile, setProfile] = useState<DietaryProfile>(() => {
    const savedPrefs = loadLocalAllergenPrefs();
    return {
      diet: null,
      allergens: savedPrefs.allergens,
      dairyFree: savedPrefs.dairyFree,
      customAllergens: savedPrefs.customAllergens,
    };
  });
  const allergenPrefsRef = useRef<SavedAllergenPrefs>({
    allergens: profile.allergens,
    dairyFree: profile.dairyFree,
    customAllergens: profile.customAllergens,
  });

  const [activeMode, setActiveMode] = useState<SearchMode>('food');
  const [foodItem, setFoodItem] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [city, setCity] = useState('');
  const [cityLatLng, setCityLatLng] = useState<LatLngPoint | undefined>(undefined);
  const [cityAutoDetected, setCityAutoDetected] = useState(false);
  const userEditedCityRef = useRef(false);
  const [cityCuisine, setCityCuisine] = useState('');

  const [gpsLatLng, setGpsLatLng] = useState<LatLngPoint | undefined>(undefined);
  const [areaContext, setAreaContext] = useState<AreaContext>({
    label: 'Nearest Area',
    source: 'fallback',
  });
  const [manualAreaCity, setManualAreaCity] = useState('');
  const [selectedBranch, setSelectedBranch] = useState<SelectedBranch | null>(null);

  const [isLocating, setIsLocating] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isStreamingResult, setIsStreamingResult] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dietSelectionError, setDietSelectionError] = useState(false);
  const [result, setResult] = useState<AnySearchResult | null>(null);
  const [lastSearchedProfileKey, setLastSearchedProfileKey] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  // Active ingredient-tagged restaurant menu for zero-call instant re-filtering & Firestore cache saves
  const [activeTaggedMenu, setActiveTaggedMenu] = useState<CachedRestaurantMenu | null>(null);
  const [activeRestaurantLinks, setActiveRestaurantLinks] = useState<GroundingLink[]>([]);
  const [activeCacheSource, setActiveCacheSource] = useState<'firestore' | 'live' | 'camera'>('live');
  const [cacheSaveState, setCacheSaveState] = useState<'idle' | 'saved'>('idle');

  // Camera / Physical Menu Scan state
  const [scanPhotos, setScanPhotos] = useState<PreparedMenuPhoto[]>([]);
  const [pendingScanConfirm, setPendingScanConfirm] = useState<PendingScanConfirmation | null>(null);
  const [scanBatchKey, setScanBatchKey] = useState(0);
  const [isSavingScan, setIsSavingScan] = useState(false);
  const [scanSaveFeedback, setScanSaveFeedback] = useState<string | null>(null);

  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);

  // One-time safety acknowledgment gate before displaying first search result
  const safetyAcknowledgedRef = useRef<boolean>(readStorageFlag(SAFETY_ACK_KEY));
  const [isSafetyGateOpen, setIsSafetyGateOpen] = useState(false);
  const pendingSearchRef = useRef<{
    mode: SearchMode;
    overrides?: {
      food?: string;
      restaurant?: string;
      cityVal?: string;
      cuisineVal?: string;
      branch?: SelectedBranch | null;
      forceRefresh?: boolean;
    };
  } | null>(null);

  // Hybrid Saved Restaurants & Dishes (works offline/anonymous via localStorage; auto-syncs via optional Google Sign-In)
  const [savedRestaurants, setSavedRestaurants] = useState<SavedRestaurant[]>(() =>
    loadLocalSavedRestaurants(),
  );
  const savedRestaurantsRef = useRef<SavedRestaurant[]>(savedRestaurants);
  const [savedDishes, setSavedDishes] = useState<SavedDish[]>(() =>
    loadLocalSavedDishes(),
  );
  const savedDishesRef = useRef<SavedDish[]>(savedDishes);
  const [isSavedDrawerOpen, setIsSavedDrawerOpen] = useState(false);
  const [savedDrawerTab, setSavedDrawerTab] = useState<'restaurants' | 'dishes'>('restaurants');
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [feedbackEntryPoint, setFeedbackEntryPoint] = useState<FeedbackEntryPoint>('header');
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isAuthChecked, setIsAuthChecked] = useState(false);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [isSyncingSaved, setIsSyncingSaved] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(() =>
    readStorageFlag(WELCOME_MODAL_KEY),
  );
  const [firstSavePromptName, setFirstSavePromptName] = useState<string | null>(
    null,
  );

  const [activeLegalPage, setActiveLegalPage] = useState<LegalPageId | null>(() => {
    if (typeof window === 'undefined') return null;
    return resolveLegalPageFromPath(window.location.pathname);
  });

  const navigateToLegalPage = useCallback((page: LegalPageId) => {
    setActiveLegalPage(page);
    if (typeof window !== 'undefined') {
      const targetPath = LEGAL_PAGE_PATHS[page];
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ legalPage: page }, '', targetPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const navigateHome = useCallback(() => {
    setActiveLegalPage(null);
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/') {
        window.history.pushState({ legalPage: null }, '', '/');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setActiveLegalPage(resolveLegalPageFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = activeLegalPage
      ? LEGAL_PAGE_TITLES[activeLegalPage]
      : DEFAULT_DOCUMENT_TITLE;
  }, [activeLegalPage]);

  const isAdmin = isAdminUser(googleUser);

  useEffect(() => {
    savedRestaurantsRef.current = savedRestaurants;
  }, [savedRestaurants]);

  useEffect(() => {
    savedDishesRef.current = savedDishes;
  }, [savedDishes]);

  const savedRestaurantIds = useMemo(
    () => new Set(savedRestaurants.map((item) => item.id)),
    [savedRestaurants],
  );

  const savedDishIds = useMemo(
    () => new Set(savedDishes.map((item) => item.id)),
    [savedDishes],
  );

  const activeFeedbackContext = useMemo<FeedbackContextPayload | null>(() => {
    if (!result) return null;
    const dietLabel = profile.diet ? DIET_DEFINITIONS[profile.diet].label : '';
    const dietPart = [dietLabel, profile.dairyFree ? 'Dairy-Free' : '']
      .filter(Boolean)
      .join(' · ');

    let subject = '';
    let contextMode: SearchMode = result.mode;
    if (result.mode === 'food') {
      subject = `Find Dish · "${result.foodItem}" in ${result.city}`;
    } else if (result.mode === 'restaurant') {
      const addrPart = result.restaurant.address
        ? ` (${result.restaurant.address})`
        : '';
      if (result.cacheSource === 'camera') {
        contextMode = 'scan';
        subject = `Scanned Menu · ${result.restaurant.name}${addrPart}`;
      } else {
        subject = `Menu Details · ${result.restaurant.name}${addrPart}`;
      }
    } else {
      const target = result.cuisine
        ? `${result.cuisine} in ${result.city}`
        : result.city;
      subject = `Explore City · ${target}`;
    }

    const summary = [subject, dietPart].filter(Boolean).join(' · ').slice(0, 280);
    return {
      summary,
      mode: contextMode,
      diet: profile.diet ?? undefined,
    };
  }, [result, profile.diet, profile.dairyFree]);

  const handleOpenFeedback = useCallback((entry: FeedbackEntryPoint) => {
    setFeedbackEntryPoint(entry);
    setIsFeedbackModalOpen(true);
  }, []);

  // Observe optional Google Sign-In, merge local restaurants & dishes, and sync /users/{uid} profile
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      setIsAuthChecked(true);
      if (isVerifiedGoogleUser(user)) {
        setGoogleUser(user);
        setAuthError(null);
        setFirstSavePromptName(null);
        setIsSyncingSaved(true);
        void Promise.all([
          mergeLocalAndCloudSaved(user.uid, savedRestaurantsRef.current),
          mergeLocalAndCloudSavedDishes(user.uid, savedDishesRef.current),
          fetchCloudAllergenPrefs(user),
        ])
          .then(([mergedRestaurants, mergedDishes, cloudAllergenPrefs]) => {
            if (!active) return;
            setSavedRestaurants(mergedRestaurants);
            setSavedDishes(mergedDishes);

            const localPrefs = allergenPrefsRef.current;
            const mergedPrefs = cloudAllergenPrefs
              ? mergeAllergenPrefs(localPrefs, cloudAllergenPrefs)
              : sanitizeAllergenPrefs(localPrefs);

            saveLocalAllergenPrefs(mergedPrefs);
            allergenPrefsRef.current = mergedPrefs;
            setProfile((prev) => ({
              ...prev,
              allergens: mergedPrefs.allergens,
              dairyFree: mergedPrefs.dairyFree,
              customAllergens: mergedPrefs.customAllergens,
            }));

            void upsertUserProfile(
              user,
              mergedRestaurants.length,
              mergedDishes.length,
              mergedPrefs,
            );
          })
          .finally(() => {
            if (active) setIsSyncingSaved(false);
          });
      } else {
        setGoogleUser(null);
        setIsAdminModalOpen(false);
        setIsSyncingSaved(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Zero-API-call instant client-side re-filtering whenever diet or allergens change on a tagged restaurant menu
  useEffect(() => {
    if (!activeTaggedMenu || !profile.diet) return;
    const evaluated = evaluateTaggedMenu(
      activeTaggedMenu,
      { ...profile, diet: profile.diet },
      activeRestaurantLinks,
      activeCacheSource,
    );
    setResult(evaluated);
    setLastSearchedProfileKey(JSON.stringify(profile));
  }, [activeTaggedMenu, activeRestaurantLinks, activeCacheSource, profile]);

  // Listen to global Tier 1 & Tier 2 Google Maps Platform quota exhaustion events
  useEffect(() => {
    const handleQuota = () => {
      setMapsQuotaExceeded(true);
    };
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  // Silent approximate area detection on mount (never triggers a browser permission prompt)
  useEffect(() => {
    let cancelled = false;

    const resolveCityLabelFromCoords = async (coords: LatLngPoint): Promise<string> => {
      try {
        const res = await fetch(
          `/api/location/reverse?lat=${encodeURIComponent(String(coords.latitude))}&lng=${encodeURIComponent(String(coords.longitude))}`,
        );
        if (!res.ok) return '';
        const data = (await res.json()) as { label?: string };
        return (data.label || '').trim();
      } catch {
        return '';
      }
    };

    const loadApproxArea = async () => {
      try {
        const res = await fetch('/api/location/approx');
        if (!res.ok || cancelled) return;
        const approx = (await res.json()) as AreaContext;
        if (cancelled) return;
        setAreaContext((prev) => (prev.source === 'gps' ? prev : approx));
        if (
          !userEditedCityRef.current &&
          approx.source === 'auto' &&
          approx.label &&
          approx.label !== 'Nearest Area' &&
          approx.label !== 'Current Area'
        ) {
          setCity(approx.label);
          setCityLatLng(approx.latLng);
          setCityAutoDetected(true);
        }
      } catch {
        // Keep silent fallback label
      }
    };

    void loadApproxArea();

    if (typeof navigator !== 'undefined' && navigator.permissions?.query && navigator.geolocation) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          if (cancelled || perm.state !== 'granted') return;
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (cancelled) return;
              const coords: LatLngPoint = {
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              };
              setGpsLatLng(coords);
              void resolveCityLabelFromCoords(coords).then((resolvedLabel) => {
                if (cancelled) return;
                setAreaContext((prev) => ({
                  label:
                    resolvedLabel ||
                    (prev.label === 'Nearest Area' ? 'Current GPS Location' : prev.label),
                  latLng: coords,
                  source: 'gps',
                }));
                if (!userEditedCityRef.current && resolvedLabel) {
                  setCity(resolvedLabel);
                  setCityLatLng(coords);
                  setCityAutoDetected(true);
                }
              });
            },
            () => {
              // Ignore silently
            },
            { timeout: 6000 },
          );
        })
        .catch(() => {
          // Permissions API not supported in this browser
        });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  const currentProfileKey = JSON.stringify(profile);
  const profileChangedSinceResult =
    result !== null &&
    !(result.mode === 'restaurant' && activeTaggedMenu !== null) &&
    lastSearchedProfileKey !== null &&
    lastSearchedProfileKey !== currentProfileKey;

  const runSearch = useCallback(
    async (
      modeToRun: SearchMode,
      overrides?: {
        food?: string;
        restaurant?: string;
        cityVal?: string;
        cuisineVal?: string;
        branch?: SelectedBranch | null;
        knownMapsUrl?: string;
        forceRefresh?: boolean;
        skipSafetyCheck?: boolean;
      },
    ) => {
      if (isLoading || modeToRun === 'scan') return;

      if (!profile.diet) {
        setDietSelectionError(true);
        setErrorMsg('Please select a diet profile in the table above before searching.');
        document.getElementById('diet-profile-bar')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
        return;
      }

      const activeProfile = { ...profile, diet: profile.diet };
      setDietSelectionError(false);

      const targetFood = (overrides?.food ?? foodItem).trim();
      const targetCuisine = (overrides?.cuisineVal ?? cityCuisine).trim();
      const activeBranch =
        overrides && 'branch' in overrides ? overrides.branch : selectedBranch;
      const targetRestaurant = (
        activeBranch?.name ||
        overrides?.restaurant ||
        restaurantName
      ).trim();

      const explicitManualArea = manualAreaCity.trim();
      const targetCity =
        modeToRun === 'restaurant'
          ? (
              overrides?.cityVal ??
              (explicitManualArea ||
                (areaContext.source === 'auto' || areaContext.source === 'gps'
                  ? areaContext.label
                  : ''))
            ).trim()
          : (overrides?.cityVal ?? city).trim();

      const effectiveLatLng =
        modeToRun === 'restaurant'
          ? activeBranch?.latLng ??
            gpsLatLng ??
            (explicitManualArea ? undefined : areaContext.latLng)
          : overrides?.cityVal && overrides.cityVal.trim() !== city.trim()
            ? undefined
            : cityLatLng ?? (cityAutoDetected ? gpsLatLng ?? areaContext.latLng : undefined);

      if (modeToRun !== 'restaurant' && !targetCity) {
        setErrorMsg('Please enter a city or zip code.');
        return;
      }
      if (modeToRun === 'food' && !targetFood) {
        setErrorMsg('Please enter a food item to search.');
        return;
      }
      if (modeToRun === 'restaurant' && !targetRestaurant) {
        setErrorMsg('Please enter a restaurant name.');
        return;
      }

      // Option B: One-time mandatory kitchen safety acknowledgment before first search result
      if (!safetyAcknowledgedRef.current && !overrides?.skipSafetyCheck) {
        pendingSearchRef.current = { mode: modeToRun, overrides };
        setIsSafetyGateOpen(true);
        return;
      }

      setIsLoading(true);
      setIsStreamingResult(false);
      setResult(null);
      setErrorMsg(null);
      setPendingScanConfirm(null);
      setScanSaveFeedback(null);

      try {
        // Option 3: Prepare Firebase auth token in parallel with Firestore cache lookup
        const authSessionPromise = ensureAnonymousSession().then(async (user) => ({
          user,
          token: user ? await user.getIdToken().catch(() => null) : null,
        }));

        const foodCacheId =
          modeToRun === 'food'
            ? buildFoodSearchCacheId(targetFood, targetCity, activeProfile)
            : '';
        const cityCacheId =
          modeToRun === 'city'
            ? buildCitySearchCacheId(
                targetCity,
                targetCuisine || undefined,
                activeProfile,
              )
            : '';

        // Cache-first lookup in shared Firebase Firestore before calling Gemini
        if (!overrides?.forceRefresh) {
          if (modeToRun === 'restaurant') {
            const candidateIds = buildCandidateMenuIds(
              targetRestaurant,
              activeBranch?.formattedAddress || targetCity,
              activeBranch?.placeId,
            );
            const cachedMenu = await getCachedRestaurantMenu(candidateIds);
            if (cachedMenu) {
              const evaluated = evaluateTaggedMenu(
                cachedMenu,
                activeProfile,
                [],
                'firestore',
              );
              setActiveTaggedMenu(cachedMenu);
              setActiveRestaurantLinks(evaluated.groundingLinks);
              setActiveCacheSource('firestore');
              setCacheSaveState('saved');
              setResult(evaluated);
              setLastSearchedProfileKey(JSON.stringify(activeProfile));
              void logSearchActivity({
                mode: 'restaurant',
                queryText: cachedMenu.restaurantName || targetRestaurant,
                city: targetCity || cachedMenu.address || '',
                diet: activeProfile.diet,
                dairyFree: activeProfile.dairyFree,
                allergens: activeProfile.allergens,
                customAllergens: activeProfile.customAllergens,
                source: 'firestore',
                resultCount: cachedMenu.dishes.length,
              });
              setIsLoading(false);
              return;
            }
          } else if (modeToRun === 'food' && foodCacheId) {
            const cachedFood = await getCachedFoodSearch(foodCacheId);
            if (cachedFood) {
              setActiveTaggedMenu(null);
              setActiveRestaurantLinks([]);
              setCacheSaveState('saved');
              setResult(cachedFood);
              setLastSearchedProfileKey(JSON.stringify(activeProfile));
              void logSearchActivity({
                mode: 'food',
                queryText: targetFood,
                city: targetCity,
                diet: activeProfile.diet,
                dairyFree: activeProfile.dairyFree,
                allergens: activeProfile.allergens,
                customAllergens: activeProfile.customAllergens,
                source: 'firestore',
                resultCount: cachedFood.restaurants.length,
              });
              setIsLoading(false);
              return;
            }
          } else if (modeToRun === 'city' && cityCacheId) {
            const cachedCity = await getCachedCitySearch(cityCacheId);
            if (cachedCity) {
              setActiveTaggedMenu(null);
              setActiveRestaurantLinks([]);
              setCacheSaveState('saved');
              setResult(cachedCity);
              setLastSearchedProfileKey(JSON.stringify(activeProfile));
              void logSearchActivity({
                mode: 'city',
                queryText: targetCuisine
                  ? `${targetCuisine} in ${targetCity}`
                  : targetCity,
                city: targetCity,
                diet: activeProfile.diet,
                dairyFree: activeProfile.dairyFree,
                allergens: activeProfile.allergens,
                customAllergens: activeProfile.customAllergens,
                source: 'firestore',
                resultCount: cachedCity.restaurants.length,
              });
              setIsLoading(false);
              return;
            }
          }
        }

        const endpoint =
          modeToRun === 'food'
            ? '/api/search/food'
            : modeToRun === 'restaurant'
              ? '/api/search/restaurant'
              : '/api/search/city';

        const body =
          modeToRun === 'food'
            ? {
                foodItem: targetFood,
                city: targetCity,
                latLng: effectiveLatLng,
                profile: activeProfile,
                forceRefresh: Boolean(overrides?.forceRefresh),
              }
            : modeToRun === 'restaurant'
              ? {
                  restaurantName: targetRestaurant,
                  city: targetCity || undefined,
                  latLng: effectiveLatLng,
                  selectedBranch: activeBranch ?? undefined,
                  knownMapsUrl: overrides?.knownMapsUrl,
                  profile: activeProfile,
                  forceRefresh: Boolean(overrides?.forceRefresh),
                }
              : {
                  city: targetCity,
                  cuisine: targetCuisine || undefined,
                  latLng: effectiveLatLng,
                  profile: activeProfile,
                  forceRefresh: Boolean(overrides?.forceRefresh),
                };

        const { user: sessionUser, token: idToken } = await authSessionPromise;
        if (!idToken) {
          throw new Error(
            'Unable to verify your session right now. Please refresh the page and try again.',
          );
        }

        let streamedFoodSummary = '';
        let streamedFoodItems: FoodMatchRestaurant[] = [];
        let streamedCitySummary = '';
        let streamedCityItems: CityRestaurantRank[] = [];
        let streamedMenu: CachedRestaurantMenu = {
          menuId: buildMenuCacheId(
            targetRestaurant,
            targetCity || activeBranch?.formattedAddress,
            activeBranch?.placeId,
          ),
          restaurantName: targetRestaurant,
          address: activeBranch?.formattedAddress || targetCity || 'Checking branch address...',
          cuisine: 'Restaurant',
          overview: '',
          placeId: activeBranch?.placeId,
          dishes: [],
          expiresAtMs: Date.now() + 29 * 24 * 60 * 60 * 1000,
        };

        const data = await fetchSearchStreamResilient<AnySearchResult>(
          endpoint,
          body,
          { user: sessionUser, token: idToken },
          (eventName, eventData) => {
            if (modeToRun === 'food') {
              if (eventName === 'meta' && typeof eventData.summary === 'string') {
                streamedFoodSummary = eventData.summary;
                setIsStreamingResult(true);
                setResult({
                  mode: 'food',
                  foodItem: targetFood,
                  city: targetCity,
                  summary: streamedFoodSummary,
                  restaurants: [...streamedFoodItems],
                  groundingLinks: [],
                });
              } else if (eventName === 'item' && eventData.restaurant) {
                streamedFoodItems = [
                  ...streamedFoodItems,
                  eventData.restaurant as FoodMatchRestaurant,
                ];
                setIsStreamingResult(true);
                setResult({
                  mode: 'food',
                  foodItem: targetFood,
                  city: targetCity,
                  summary: streamedFoodSummary,
                  restaurants: streamedFoodItems,
                  groundingLinks: [],
                });
              }
            } else if (modeToRun === 'city') {
              if (eventName === 'meta' && typeof eventData.summary === 'string') {
                streamedCitySummary = eventData.summary;
                setIsStreamingResult(true);
                setResult({
                  mode: 'city',
                  city: targetCity,
                  cuisine: targetCuisine || undefined,
                  summary: streamedCitySummary,
                  restaurants: [...streamedCityItems],
                  groundingLinks: [],
                });
              } else if (eventName === 'item' && eventData.restaurant) {
                streamedCityItems = [
                  ...streamedCityItems,
                  eventData.restaurant as CityRestaurantRank,
                ];
                setIsStreamingResult(true);
                setResult({
                  mode: 'city',
                  city: targetCity,
                  cuisine: targetCuisine || undefined,
                  summary: streamedCitySummary,
                  restaurants: streamedCityItems,
                  groundingLinks: [],
                });
              }
            } else if (modeToRun === 'restaurant') {
              if (eventName === 'meta' && eventData.restaurant) {
                const metaRest = eventData.restaurant as {
                  name?: string;
                  address?: string;
                  cuisine?: string;
                  overview?: string;
                  mapsUrl?: string;
                };
                streamedMenu = {
                  ...streamedMenu,
                  restaurantName: metaRest.name || streamedMenu.restaurantName,
                  address: metaRest.address || streamedMenu.address,
                  cuisine: metaRest.cuisine || streamedMenu.cuisine,
                  overview: metaRest.overview || streamedMenu.overview,
                  mapsUrl: metaRest.mapsUrl || streamedMenu.mapsUrl,
                };
                setIsStreamingResult(true);
                setResult(evaluateTaggedMenu(streamedMenu, activeProfile, [], 'live'));
              } else if (eventName === 'item' && Array.isArray(eventData.dishes)) {
                const incoming = eventData.dishes as TaggedMenuDish[];
                streamedMenu = {
                  ...streamedMenu,
                  dishes: [...streamedMenu.dishes, ...incoming],
                };
                setIsStreamingResult(true);
                setResult(evaluateTaggedMenu(streamedMenu, activeProfile, [], 'live'));
              }
            }
          },
        );

        setIsStreamingResult(false);

        if (data.mode === 'restaurant' && data.taggedMenu) {
          const aliasIds = buildCandidateMenuIds(
            data.taggedMenu.restaurantName,
            targetCity || data.taggedMenu.address,
            data.taggedMenu.placeId,
          ).slice(0, 2);

          setActiveTaggedMenu(data.taggedMenu);
          setActiveRestaurantLinks(data.groundingLinks);
          setActiveCacheSource('live');
          setCacheSaveState('idle');
          setResult(data);
          setLastSearchedProfileKey(JSON.stringify(activeProfile));

          void saveCachedRestaurantMenu(data.taggedMenu, aliasIds).then((status) => {
            setCacheSaveState(
              status === 'saved' || status === 'skipped-fresh' ? 'saved' : 'idle',
            );
          });
        } else if (data.mode === 'food') {
          setActiveTaggedMenu(null);
          setActiveRestaurantLinks([]);
          setCacheSaveState('idle');
          setResult({ ...data, cacheSource: 'live', cachedAtMs: Date.now() });
          setLastSearchedProfileKey(JSON.stringify(activeProfile));

          if (foodCacheId && data.restaurants.length > 0) {
            void saveCachedFoodSearch(foodCacheId, data, activeProfile).then(
              (status) => {
                setCacheSaveState(
                  status === 'saved' || status === 'skipped-fresh' ? 'saved' : 'idle',
                );
              },
            );
          }
        } else if (data.mode === 'city') {
          setActiveTaggedMenu(null);
          setActiveRestaurantLinks([]);
          setCacheSaveState('idle');
          setResult({ ...data, cacheSource: 'live', cachedAtMs: Date.now() });
          setLastSearchedProfileKey(JSON.stringify(activeProfile));

          if (cityCacheId && data.restaurants.length > 0) {
            void saveCachedCitySearch(cityCacheId, data, activeProfile).then(
              (status) => {
                setCacheSaveState(
                  status === 'saved' || status === 'skipped-fresh' ? 'saved' : 'idle',
                );
              },
            );
          }
        } else {
          setActiveTaggedMenu(null);
          setActiveRestaurantLinks([]);
          setCacheSaveState('idle');
          setResult(data);
          setLastSearchedProfileKey(JSON.stringify(activeProfile));
        }

        const loggedQueryText =
          modeToRun === 'food'
            ? targetFood
            : modeToRun === 'restaurant'
              ? data.mode === 'restaurant'
                ? data.restaurant.name || targetRestaurant
                : targetRestaurant
              : targetCuisine
                ? `${targetCuisine} in ${targetCity}`
                : targetCity;

        const loggedCity =
          modeToRun === 'restaurant'
            ? targetCity || (data.mode === 'restaurant' ? data.restaurant.address : '')
            : targetCity;

        const loggedResultCount =
          data.mode === 'restaurant'
            ? data.taggedMenu?.dishes.length ??
              data.readyToOrder.length +
                data.orderWithTweaks.length +
                data.doNotOrder.length
            : data.restaurants.length;

        void logSearchActivity({
          mode: modeToRun,
          queryText: loggedQueryText,
          city: loggedCity,
          diet: activeProfile.diet,
          dairyFree: activeProfile.dairyFree,
          allergens: activeProfile.allergens,
          customAllergens: activeProfile.customAllergens,
          source: 'live',
          resultCount: loggedResultCount,
        });
      } catch (err) {
        setIsStreamingResult(false);
        setErrorMsg(
          formatSearchErrorMessage(
            err,
            'Unable to fetch grounded restaurant data right now.',
          ),
        );
      } finally {
        setIsStreamingResult(false);
        setIsLoading(false);
      }
    },
    [
      city,
      cityLatLng,
      cityAutoDetected,
      cityCuisine,
      foodItem,
      restaurantName,
      manualAreaCity,
      areaContext,
      gpsLatLng,
      selectedBranch,
      profile,
      isLoading,
    ],
  );

  const handleLoadExistingCachedMenu = useCallback(
    (cachedMenu: CachedRestaurantMenu) => {
      if (!profile.diet) {
        setDietSelectionError(true);
        setErrorMsg('Please select a diet profile in the table above before viewing results.');
        document.getElementById('diet-profile-bar')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
        return;
      }
      const activeProfile = { ...profile, diet: profile.diet };
      setDietSelectionError(false);
      setErrorMsg(null);
      setPendingScanConfirm(null);
      setScanSaveFeedback(null);

      const evaluated = evaluateTaggedMenu(
        cachedMenu,
        activeProfile,
        [],
        'firestore',
      );
      setActiveTaggedMenu(cachedMenu);
      setActiveRestaurantLinks(evaluated.groundingLinks);
      setActiveCacheSource('firestore');
      setCacheSaveState('saved');
      setResult(evaluated);
      setLastSearchedProfileKey(JSON.stringify(activeProfile));

      void logSearchActivity({
        mode: 'scan',
        queryText: cachedMenu.restaurantName || restaurantName || 'Saved Menu',
        city: cachedMenu.address || manualAreaCity.trim() || city.trim(),
        diet: activeProfile.diet,
        dairyFree: activeProfile.dairyFree,
        allergens: activeProfile.allergens,
        customAllergens: activeProfile.customAllergens,
        source: 'firestore',
        resultCount: cachedMenu.dishes.length,
      });
    },
    [profile, restaurantName, manualAreaCity, city],
  );

  const runMenuScan = useCallback(
    async (skipSafetyCheck = false) => {
      if (isLoading) return;

      if (!profile.diet) {
        setDietSelectionError(true);
        setErrorMsg('Please select a diet profile in the table above before scanning a menu.');
        document.getElementById('diet-profile-bar')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
        return;
      }

      if (scanPhotos.length === 0) {
        setErrorMsg('Please take or upload at least one photo of a physical menu first.');
        return;
      }

      if (!safetyAcknowledgedRef.current && !skipSafetyCheck) {
        pendingSearchRef.current = { mode: 'scan' };
        setIsSafetyGateOpen(true);
        return;
      }

      const activeProfile = { ...profile, diet: profile.diet };
      setDietSelectionError(false);
      setIsLoading(true);
      setErrorMsg(null);
      setPendingScanConfirm(null);
      setScanSaveFeedback(null);

      const effectiveCity =
        manualAreaCity.trim() ||
        (areaContext.source === 'auto' || areaContext.source === 'gps'
          ? areaContext.label
          : '') ||
        city.trim();

      try {
        const sessionUser = await ensureAnonymousSession();
        let idToken = sessionUser ? await sessionUser.getIdToken() : null;
        if (!idToken) {
          throw new Error(
            'Unable to verify your session right now. Please refresh the page and try again.',
          );
        }

        const payload = {
          images: scanPhotos.map((photo) => ({
            mimeType: photo.mimeType,
            data: photo.base64Data,
          })),
          restaurantName: selectedBranch?.name || restaurantName.trim() || undefined,
          city: effectiveCity || undefined,
          selectedBranch: selectedBranch ?? undefined,
          profile: activeProfile,
        };

        const sendScanRequest = (token: string) =>
          fetchJsonResilient('/api/search/menu-scan', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-DietGuard-Client': 'web-v1',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(payload),
          });

        let { response, rawText } = await sendScanRequest(idToken);
        if (response.status === 401 && sessionUser) {
          idToken = await sessionUser.getIdToken(true);
          ({ response, rawText } = await sendScanRequest(idToken));
        }

        const data = safeParseJson<Partial<MenuScanApiResponse> & { error?: string }>(
          rawText,
        );
        if (!response.ok || !data || !data.result) {
          throw new Error(
            data?.error ||
              'Could not extract dishes from those photos. Please retake in brighter light and try again.',
          );
        }

        const scanResult = data.result;
        setActiveTaggedMenu(scanResult.taggedMenu ?? null);
        setActiveRestaurantLinks(scanResult.groundingLinks);
        setActiveCacheSource('camera');
        setCacheSaveState('idle');
        setResult(scanResult);
        setLastSearchedProfileKey(JSON.stringify(activeProfile));

        setScanBatchKey((prev) => prev + 1);
        setPendingScanConfirm({
          detectedRestaurantName: data.detectedRestaurantName || '',
          detectedAddress: data.detectedAddress || '',
          detectedCuisine: data.detectedCuisine || '',
          confidence: data.restaurantNameConfidence || 'low',
          extractedDishCount:
            data.extractedDishCount || scanResult.taggedMenu?.dishes.length || 0,
          initialBranch: selectedBranch,
        });

        setScanPhotos([]);

        void logSearchActivity({
          mode: 'scan',
          queryText:
            scanResult.restaurant.name ||
            selectedBranch?.name ||
            restaurantName.trim() ||
            'Scanned Physical Menu',
          city: scanResult.restaurant.address || effectiveCity,
          diet: activeProfile.diet,
          dairyFree: activeProfile.dairyFree,
          allergens: activeProfile.allergens,
          customAllergens: activeProfile.customAllergens,
          source: 'live',
          resultCount:
            scanResult.taggedMenu?.dishes.length ??
            scanResult.readyToOrder.length +
              scanResult.orderWithTweaks.length +
              scanResult.doNotOrder.length,
        });
      } catch (err) {
        setErrorMsg(
          formatSearchErrorMessage(
            err,
            'Unable to scan those menu photos right now. Please try again.',
          ),
        );
      } finally {
        setIsLoading(false);
      }
    },
    [
      isLoading,
      profile,
      scanPhotos,
      manualAreaCity,
      areaContext,
      city,
      selectedBranch,
      restaurantName,
    ],
  );

  const handleConfirmAndSaveScannedMenu = useCallback(
    async ({
      restaurantName: confirmedName,
      addressOrCity,
      branch,
    }: {
      restaurantName: string;
      addressOrCity: string;
      branch: SelectedBranch | null;
    }) => {
      if (!activeTaggedMenu || !profile.diet || isSavingScan) return;

      setIsSavingScan(true);
      setErrorMsg(null);
      try {
        const cleanName = confirmedName.trim();
        const cleanArea = addressOrCity.trim();
        const menuId = buildMenuCacheId(cleanName, cleanArea, branch?.placeId);
        const mapsUrl = branch?.placeId
          ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(branch.placeId)}`
          : activeTaggedMenu.mapsUrl;

        const updatedMenu: CachedRestaurantMenu = {
          ...activeTaggedMenu,
          menuId,
          restaurantName: cleanName,
          address: cleanArea,
          placeId: branch?.placeId ?? activeTaggedMenu.placeId,
          mapsUrl,
          menuSource: 'camera',
          updatedAtMs: Date.now(),
        };

        const aliasIds = buildCandidateMenuIds(
          cleanName,
          cleanArea,
          branch?.placeId,
        ).slice(0, 2);

        const saveRes = await saveOrMergeScannedMenu(updatedMenu, aliasIds);
        const finalMenu = saveRes.mergedMenu ?? updatedMenu;
        const activeProfile = { ...profile, diet: profile.diet };
        const evaluated = evaluateTaggedMenu(
          finalMenu,
          activeProfile,
          activeRestaurantLinks,
          'camera',
        );

        setActiveTaggedMenu(finalMenu);
        setResult(evaluated);
        setLastSearchedProfileKey(JSON.stringify(activeProfile));
        setRestaurantName(cleanName);
        if (branch) {
          setSelectedBranch(branch);
        }

        if (saveRes.status === 'merged') {
          setCacheSaveState('saved');
          setScanSaveFeedback(
            saveRes.addedCount > 0
              ? `Merged ${saveRes.addedCount} new dish${saveRes.addedCount === 1 ? '' : 'es'} into ${cleanName} (${saveRes.totalCount} total dishes now shared).`
              : `Updated ${cleanName} in the shared menu database (${saveRes.totalCount} total dishes).`,
          );
        } else if (saveRes.status === 'created') {
          setCacheSaveState('saved');
          setScanSaveFeedback(
            `Saved ${saveRes.totalCount} dishes for ${cleanName} to the shared menu database.`,
          );
        } else if (saveRes.status === 'already-covered') {
          setCacheSaveState('saved');
          setScanSaveFeedback(
            `${cleanName} already had these dishes saved—loaded the full ${saveRes.totalCount}-dish shared menu.`,
          );
        } else {
          setErrorMsg(
            'Could not save to the shared database right now, but your screened results remain available below.',
          );
        }
      } catch {
        setErrorMsg(
          'Could not save to the shared database right now, but your screened results remain available below.',
        );
      } finally {
        setIsSavingScan(false);
      }
    },
    [activeTaggedMenu, activeRestaurantLinks, profile, isSavingScan],
  );

  const handleScanMorePages = useCallback(() => {
    setActiveMode('scan');
    setErrorMsg(null);
    if (result?.mode === 'restaurant') {
      const targetName = result.restaurant.name;
      const targetAddress = result.restaurant.address;
      if (targetName) {
        setRestaurantName(targetName);
      }
      if (activeTaggedMenu?.placeId && targetName) {
        setSelectedBranch({
          placeId: activeTaggedMenu.placeId,
          name: targetName,
          formattedAddress: targetAddress,
        });
      } else if (targetAddress) {
        setManualAreaCity(targetAddress);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [result, activeTaggedMenu]);

  const handleUseLocation = () => {
    if (!navigator.geolocation) {
      setErrorMsg(
        'Geolocation is not supported by your browser. Enter a city or zip code manually.',
      );
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: LatLngPoint = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        setGpsLatLng(coords);
        setManualAreaCity('');
        void fetch(
          `/api/location/reverse?lat=${encodeURIComponent(String(coords.latitude))}&lng=${encodeURIComponent(String(coords.longitude))}`,
        )
          .then((res) => (res.ok ? (res.json() as Promise<{ label?: string }>) : { label: '' }))
          .catch(() => ({ label: '' }))
          .then((data) => {
            const resolvedLabel = (data.label || '').trim();
            setAreaContext((prev) => ({
              label:
                resolvedLabel ||
                (prev.label === 'Nearest Area' ? 'Current GPS Location' : prev.label),
              latLng: coords,
              source: 'gps',
            }));
            if (resolvedLabel) {
              userEditedCityRef.current = false;
              setCity(resolvedLabel);
              setCityLatLng(coords);
              setCityAutoDetected(true);
            }
            setIsLocating(false);
          });
      },
      () => {
        setIsLocating(false);
        setErrorMsg(
          'Location permission declined. You can search or set an area manually.',
        );
      },
      { timeout: 8000 },
    );
  };

  const handleCityInputChange = useCallback((val: string) => {
    userEditedCityRef.current = true;
    setCity(val);
    setCityLatLng(undefined);
    setCityAutoDetected(false);
  }, []);

  const handleSelectCity = useCallback((cityLabel: string, coords?: LatLngPoint) => {
    userEditedCityRef.current = true;
    setCity(cityLabel);
    setCityLatLng(coords);
    setCityAutoDetected(false);
  }, []);

  const handleSelectBranch = useCallback(
    (branch: SelectedBranch | null, runImmediately = false) => {
      setSelectedBranch(branch);
      if (branch) {
        setRestaurantName(branch.name);
        if (runImmediately) {
          void runSearch('restaurant', {
            restaurant: branch.name,
            branch,
          });
        }
      }
    },
    [runSearch],
  );

  const handleQuickPreset = (
    presetMode: SearchMode,
    primary: string,
    presetCity?: string,
  ) => {
    setActiveMode(presetMode);
    if (presetMode === 'food') {
      const target = presetCity || city;
      userEditedCityRef.current = true;
      setCity(target);
      setCityLatLng(undefined);
      setCityAutoDetected(false);
      setFoodItem(primary);
      void runSearch('food', { food: primary, cityVal: target });
    } else if (presetMode === 'restaurant') {
      setSelectedBranch(null);
      setRestaurantName(primary);
      void runSearch('restaurant', {
        restaurant: primary,
        cityVal: presetCity,
        branch: null,
      });
    } else {
      const target = presetCity || city;
      userEditedCityRef.current = true;
      setCity(target);
      setCityLatLng(undefined);
      setCityAutoDetected(false);
      setCityCuisine(primary);
      void runSearch('city', { cityVal: target, cuisineVal: primary });
    }
  };

  const handleInspectRestaurant = (
    name: string,
    targetCity: string,
    address?: string,
    mapsUrl?: string,
  ) => {
    const cleanAddress = (address || '').trim();
    const placeIdMatch = mapsUrl?.match(/[?&]place_id=([^&]+)/i) ||
      mapsUrl?.match(/place_id:([^&]+)/i);
    const extractedPlaceId = placeIdMatch ? decodeURIComponent(placeIdMatch[1]) : '';
    const knownBranch: SelectedBranch | null = cleanAddress
      ? {
          placeId: extractedPlaceId,
          name,
          formattedAddress: cleanAddress,
        }
      : null;

    setActiveMode('restaurant');
    setSelectedBranch(knownBranch);
    setRestaurantName(name);
    setManualAreaCity(targetCity);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    void runSearch('restaurant', {
      restaurant: name,
      cityVal: targetCity,
      branch: knownBranch,
      knownMapsUrl: mapsUrl,
    });
  };

  const handleRefreshLiveMenu = () => {
    const targetName =
      (result?.mode === 'restaurant' ? result.restaurant.name : '') ||
      selectedBranch?.name ||
      restaurantName;
    if (!targetName.trim()) return;
    void runSearch('restaurant', {
      restaurant: targetName,
      forceRefresh: true,
    });
  };

  const handleRefreshSearch = () => {
    if (!result) return;
    if (result.mode === 'food') {
      void runSearch('food', {
        food: result.foodItem || foodItem,
        cityVal: result.city || city,
        forceRefresh: true,
      });
    } else if (result.mode === 'city') {
      void runSearch('city', {
        cityVal: result.city || city,
        cuisineVal: result.cuisine ?? cityCuisine,
        forceRefresh: true,
      });
    }
  };

  const handleAcknowledgeSafety = () => {
    safetyAcknowledgedRef.current = true;
    writeStorageFlag(SAFETY_ACK_KEY);
    setIsSafetyGateOpen(false);
    const pending = pendingSearchRef.current;
    pendingSearchRef.current = null;
    if (pending) {
      if (pending.mode === 'scan') {
        void runMenuScan(true);
      } else {
        void runSearch(pending.mode, {
          ...pending.overrides,
          skipSafetyCheck: true,
        });
      }
    }
  };

  const handleSignInWithGoogle = async () => {
    if (isAuthBusy) return;
    setIsAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      const code = (error as { code?: string })?.code || '';
      if (
        code !== 'auth/popup-closed-by-user' &&
        code !== 'auth/cancelled-popup-request'
      ) {
        setAuthError(
          code === 'auth/popup-blocked'
            ? 'Popup was blocked by your browser. Please allow popups for this site and try again.'
            : 'Google Sign-In could not be completed. Your restaurants and dishes remain safely saved on this browser.',
        );
      }
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleSignOutToGuest = async () => {
    if (isAuthBusy) return;
    setIsAuthBusy(true);
    setAuthError(null);
    try {
      await signOutToGuest();
    } catch {
      setAuthError('Unable to sign out right now. Please try again.');
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleDismissWelcomeModal = () => {
    setWelcomeDismissed(true);
    writeStorageFlag(WELCOME_MODAL_KEY);
  };

  const handleDismissFirstSavePrompt = () => {
    setFirstSavePromptName(null);
    writeStorageFlag(FIRST_SAVE_PROMPT_KEY);
  };

  const handleToggleSaveRestaurant = (candidate: SaveRestaurantCandidate) => {
    const alreadySaved = savedRestaurantsRef.current.some(
      (item) => item.id === candidate.id,
    );

    if (alreadySaved) {
      const next = savedRestaurantsRef.current.filter(
        (item) => item.id !== candidate.id,
      );
      setSavedRestaurants(next);
      saveLocalSavedRestaurants(next);
      if (googleUser) {
        void deleteCloudSavedRestaurant(googleUser.uid, candidate.id);
        void upsertUserProfile(googleUser, next.length, savedDishesRef.current.length);
      }
    } else {
      const newEntry: SavedRestaurant = {
        ...candidate,
        savedAtMs: Date.now(),
      };
      const next = [newEntry, ...savedRestaurantsRef.current].slice(0, 100);
      setSavedRestaurants(next);
      saveLocalSavedRestaurants(next);
      if (googleUser) {
        void upsertCloudSavedRestaurant(googleUser.uid, newEntry);
        void upsertUserProfile(googleUser, next.length, savedDishesRef.current.length);
      } else if (!readStorageFlag(FIRST_SAVE_PROMPT_KEY)) {
        writeStorageFlag(FIRST_SAVE_PROMPT_KEY);
        setFirstSavePromptName(candidate.restaurantName);
      }
    }
  };

  const handleRemoveSavedRestaurant = (id: string) => {
    const next = savedRestaurantsRef.current.filter((item) => item.id !== id);
    setSavedRestaurants(next);
    saveLocalSavedRestaurants(next);
    if (googleUser) {
      void deleteCloudSavedRestaurant(googleUser.uid, id);
      void upsertUserProfile(googleUser, next.length, savedDishesRef.current.length);
    }
  };

  const handleToggleSaveDish = (candidate: SaveDishCandidate) => {
    const alreadySaved = savedDishesRef.current.some(
      (item) => item.id === candidate.id,
    );

    if (alreadySaved) {
      const next = savedDishesRef.current.filter(
        (item) => item.id !== candidate.id,
      );
      setSavedDishes(next);
      saveLocalSavedDishes(next);
      if (googleUser) {
        void deleteCloudSavedDish(googleUser.uid, candidate.id);
        void upsertUserProfile(googleUser, savedRestaurantsRef.current.length, next.length);
      }
    } else {
      const newEntry: SavedDish = {
        ...candidate,
        savedAtMs: Date.now(),
      };
      const next = [newEntry, ...savedDishesRef.current].slice(0, 200);
      setSavedDishes(next);
      saveLocalSavedDishes(next);
      if (googleUser) {
        void upsertCloudSavedDish(googleUser.uid, newEntry);
        void upsertUserProfile(googleUser, savedRestaurantsRef.current.length, next.length);
      } else if (!readStorageFlag(FIRST_SAVE_PROMPT_KEY)) {
        writeStorageFlag(FIRST_SAVE_PROMPT_KEY);
        setFirstSavePromptName(candidate.dishName);
      }
    }
  };

  const handleRemoveSavedDish = (id: string) => {
    const next = savedDishesRef.current.filter((item) => item.id !== id);
    setSavedDishes(next);
    saveLocalSavedDishes(next);
    if (googleUser) {
      void deleteCloudSavedDish(googleUser.uid, id);
      void upsertUserProfile(googleUser, savedRestaurantsRef.current.length, next.length);
    }
  };

  const handleInspectSavedRestaurant = (saved: SavedRestaurant) => {
    setIsSavedDrawerOpen(false);
    setActiveMode('restaurant');
    setRestaurantName(saved.restaurantName);
    const areaLabel = saved.city || saved.address;
    setManualAreaCity(areaLabel);

    const branch: SelectedBranch | null = saved.placeId
      ? {
          placeId: saved.placeId,
          name: saved.restaurantName,
          formattedAddress: saved.address || areaLabel,
        }
      : null;

    setSelectedBranch(branch);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    void runSearch('restaurant', {
      restaurant: saved.restaurantName,
      cityVal: areaLabel,
      branch,
    });
  };

  const handleInspectSavedDish = (dish: SavedDish) => {
    setIsSavedDrawerOpen(false);
    setActiveMode('restaurant');
    setRestaurantName(dish.restaurantName);
    const areaLabel = dish.city || dish.restaurantAddress;
    setManualAreaCity(areaLabel);

    const branch: SelectedBranch | null = dish.placeId
      ? {
          placeId: dish.placeId,
          name: dish.restaurantName,
          formattedAddress: dish.restaurantAddress || areaLabel,
        }
      : null;

    setSelectedBranch(branch);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    void runSearch('restaurant', {
      restaurant: dish.restaurantName,
      cityVal: areaLabel,
      branch,
    });
  };

  const appShell = (
    <div id="top" className="min-h-screen flex flex-col bg-[#F9F9F7] text-[#141B17]">
      {mapsQuotaExceeded ? (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      ) : null}

      <TopNavHeader
        activeMode={activeMode}
        onSelectMode={(mode) => {
          setActiveMode(mode);
          if (activeLegalPage) {
            navigateHome();
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
        onGoHome={navigateHome}
        onOpenFeedback={() => handleOpenFeedback('header')}
        totalSavedCount={savedRestaurants.length + savedDishes.length}
        onOpenSaved={() => {
          setSavedDrawerTab(
            savedRestaurants.length === 0 && savedDishes.length > 0
              ? 'dishes'
              : 'restaurants',
          );
          setIsSavedDrawerOpen(true);
        }}
        googleUserEmail={googleUser?.email ?? null}
        googleUserName={googleUser?.displayName ?? null}
        isAuthBusy={isAuthBusy}
        onSignIn={() => void handleSignInWithGoogle()}
        onSignOut={() => void handleSignOutToGuest()}
        isAdmin={isAdmin}
        onOpenAdmin={() => setIsAdminModalOpen(true)}
      />

      {!activeLegalPage ? (
        <DietProfileBar
          profile={profile}
          onChangeProfile={(next) => {
            const prevPrefs: SavedAllergenPrefs = {
              allergens: profile.allergens,
              dairyFree: profile.dairyFree,
              customAllergens: profile.customAllergens,
            };
            const nextPrefs = sanitizeAllergenPrefs({
              allergens: next.allergens,
              dairyFree: next.dairyFree,
              customAllergens: next.customAllergens,
            });
            setProfile({
              diet: next.diet,
              allergens: nextPrefs.allergens,
              dairyFree: nextPrefs.dairyFree,
              customAllergens: nextPrefs.customAllergens,
            });

            if (!areAllergenPrefsEqual(prevPrefs, nextPrefs)) {
              allergenPrefsRef.current = nextPrefs;
              saveLocalAllergenPrefs(nextPrefs);
              if (googleUser) {
                void upsertUserProfile(
                  googleUser,
                  savedRestaurantsRef.current.length,
                  savedDishesRef.current.length,
                  nextPrefs,
                );
              }
            }

            if (next.diet) {
              setDietSelectionError(false);
              setErrorMsg((prev) =>
                prev?.includes('select a diet profile') ? null : prev,
              );
            }
          }}
          highlightDietSelection={dietSelectionError}
        />
      ) : null}

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        {activeLegalPage ? (
          <LegalSupportPages
            page={activeLegalPage}
            onNavigatePage={navigateToLegalPage}
            onBackHome={navigateHome}
            onOpenFeedback={() => handleOpenFeedback('header')}
          />
        ) : (
          <>
            <SearchWorkspace
          activeMode={activeMode}
          onChangeMode={setActiveMode}
          diet={profile.diet}
          profile={profile}
          onSelectDiet={(selectedDiet) => {
            setProfile((prev) => ({ ...prev, diet: selectedDiet }));
            setDietSelectionError(false);
            setErrorMsg((prev) =>
              prev?.includes('select a diet profile') ? null : prev,
            );
          }}
          onOpenRules={() => setIsRulesModalOpen(true)}
          foodItem={foodItem}
          onChangeFoodItem={setFoodItem}
          restaurantName={restaurantName}
          onChangeRestaurantName={setRestaurantName}
          city={city}
          onChangeCity={handleCityInputChange}
          onSelectCity={handleSelectCity}
          cityAutoDetected={cityAutoDetected}
          cityCuisine={cityCuisine}
          onChangeCityCuisine={setCityCuisine}
          areaContext={areaContext}
          manualAreaCity={manualAreaCity}
          onChangeManualAreaCity={setManualAreaCity}
          onResetAutoArea={() => setManualAreaCity('')}
          selectedBranch={selectedBranch}
          onSelectBranch={handleSelectBranch}
          hasGpsCoords={Boolean(gpsLatLng)}
          onUseLocation={handleUseLocation}
          isLocating={isLocating}
          isLoading={isLoading}
          mapsAvailable={Boolean(MAPS_API_KEY)}
          onSubmitSearch={() => void runSearch(activeMode)}
          onQuickPreset={handleQuickPreset}
          showIntroPanel={!result && !isLoading}
          scanPhotos={scanPhotos}
          onChangeScanPhotos={setScanPhotos}
          onScanMenu={() => void runMenuScan()}
          onLoadExistingCachedMenu={handleLoadExistingCachedMenu}
        />

        {/* Stale Profile Notice (shown for Find Dish & Explore City; Audit Menu re-filters instantly) */}
        {profileChangedSinceResult && !isLoading ? (
          <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-[#78350F]">
              You updated your dietary or allergen profile. Refresh the current search so results reflect your new strictness rules.
            </p>
            <button
              type="button"
              onClick={() => void runSearch(activeMode)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#141B17] bg-white border border-[#F59E0B] rounded-lg hover:bg-[#FEF3C7] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh Results
            </button>
          </div>
        ) : null}

        {/* Error Alert */}
        {errorMsg ? (
          <div
            role="alert"
            className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-[#991B1B]"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  {activeMode === 'scan'
                    ? 'Menu scan could not be completed'
                    : 'Search could not be completed'}
                </p>
                <p className="text-xs mt-0.5">{errorMsg}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                activeMode === 'scan' ? void runMenuScan() : void runSearch(activeMode)
              }
              disabled={isLoading || (activeMode === 'scan' && scanPhotos.length === 0)}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#991B1B] bg-white border border-[#FCA5A5] rounded-lg hover:bg-[#FEE2E2] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              {activeMode === 'scan' ? 'Retry Scan' : 'Retry Search'}
            </button>
          </div>
        ) : null}

        {/* Loading Skeleton */}
        {isLoading && !isStreamingResult ? (
          <div aria-live="polite" className="space-y-4">
            <div className="bg-white border border-[#DCE2DD] rounded-xl p-6 space-y-3 animate-pulse">
              <div className="h-5 w-64 bg-[#E6EBE7] rounded" />
              <div className="h-4 w-full max-w-xl bg-[#EEF2EE] rounded" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {[1, 2, 3, 4].map((skeleton) => (
                <div
                  key={skeleton}
                  className="bg-white border border-[#DCE2DD] rounded-xl p-5 space-y-3 animate-pulse"
                >
                  <div className="flex justify-between">
                    <div className="h-5 w-44 bg-[#E6EBE7] rounded" />
                    <div className="h-6 w-24 bg-[#EEF2EE] rounded" />
                  </div>
                  <div className="h-3.5 w-60 bg-[#EEF2EE] rounded" />
                  <div className="h-14 w-full bg-[#F4F6F4] rounded" />
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Post-Scan Restaurant Confirm & Additive Merge Bar */}
        {!isLoading &&
        result &&
        result.mode === 'restaurant' &&
        pendingScanConfirm ? (
          <ScanConfirmBar
            key={scanBatchKey}
            pending={pendingScanConfirm}
            defaultCity={
              manualAreaCity.trim() ||
              (areaContext.source === 'auto' || areaContext.source === 'gps'
                ? areaContext.label
                : '') ||
              city.trim()
            }
            biasLatLng={gpsLatLng ?? areaContext.latLng ?? cityLatLng}
            isSaving={isSavingScan}
            saveFeedback={scanSaveFeedback}
            onConfirmAndSave={(confirmed) =>
              void handleConfirmAndSaveScannedMenu(confirmed)
            }
            onDismissPrivate={() => {
              setPendingScanConfirm(null);
              setScanSaveFeedback(null);
            }}
            renderRestaurantPicker={({
              value,
              onChangeValue,
              biasLatLng: pickerBias,
              selectedBranch: pickedBranch,
              onSelectBranch: onPickBranch,
              placeholder,
            }) => (
              <BranchAutocompleteField
                id="scan-confirm-restaurant-input"
                value={value}
                onChangeValue={onChangeValue}
                biasLatLng={pickerBias}
                selectedBranch={pickedBranch}
                onSelectBranch={(picked) => onPickBranch(picked)}
                mapsAvailable={Boolean(MAPS_API_KEY)}
                isLoadingSearch={isSavingScan}
                placeholder={placeholder}
                inputBgClass="bg-white"
              />
            )}
          />
        ) : null}

        {/* Grounded Results (including progressive streaming while loading) */}
        {(!isLoading || isStreamingResult) && result ? (
          <ResultViews
            result={result}
            savedDishIds={savedDishIds}
            savedDishCount={savedDishes.length}
            onToggleSaveDish={handleToggleSaveDish}
            onInspectRestaurant={handleInspectRestaurant}
            onOpenSavedDishes={() => {
              setSavedDrawerTab('dishes');
              setIsSavedDrawerOpen(true);
            }}
            onRefreshLiveMenu={handleRefreshLiveMenu}
            onRefreshSearch={handleRefreshSearch}
            onScanMorePages={handleScanMorePages}
            cacheSaveState={cacheSaveState}
            savedRestaurantIds={savedRestaurantIds}
            onToggleSaveRestaurant={handleToggleSaveRestaurant}
            onOpenFeedback={() => handleOpenFeedback('results')}
            isStreaming={isStreamingResult}
          />
        ) : null}
          </>
        )}
      </main>

      <footer className="border-t border-[#E4E7E4] bg-white py-6 px-4 sm:px-6 mt-auto">
        <div className="max-w-6xl mx-auto flex flex-col gap-4 text-xs text-[#55635B]">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <span className="font-medium text-[#3C4A42]">
              DietGuard — Verified Dietary &amp; Allergen Menu Screening
            </span>
            <nav
              aria-label="Footer navigation"
              className="flex flex-wrap items-center gap-x-5 gap-y-2 font-medium"
            >
              <a
                href={LEGAL_PAGE_PATHS.privacy}
                onClick={(e) => {
                  e.preventDefault();
                  navigateToLegalPage('privacy');
                }}
                className={`hover:text-[#14532D] hover:underline whitespace-nowrap ${
                  activeLegalPage === 'privacy' ? 'text-[#14532D] font-semibold underline' : ''
                }`}
              >
                Privacy Policy
              </a>
              <a
                href={LEGAL_PAGE_PATHS.terms}
                onClick={(e) => {
                  e.preventDefault();
                  navigateToLegalPage('terms');
                }}
                className={`hover:text-[#14532D] hover:underline whitespace-nowrap ${
                  activeLegalPage === 'terms' ? 'text-[#14532D] font-semibold underline' : ''
                }`}
              >
                Terms of Use
              </a>
              <a
                href={LEGAL_PAGE_PATHS.dmca}
                onClick={(e) => {
                  e.preventDefault();
                  navigateToLegalPage('dmca');
                }}
                className={`hover:text-[#14532D] hover:underline whitespace-nowrap ${
                  activeLegalPage === 'dmca' ? 'text-[#14532D] font-semibold underline' : ''
                }`}
              >
                DMCA Compliance
              </a>
              <a
                href={LEGAL_PAGE_PATHS.support}
                onClick={(e) => {
                  e.preventDefault();
                  navigateToLegalPage('support');
                }}
                className={`hover:text-[#14532D] hover:underline whitespace-nowrap ${
                  activeLegalPage === 'support' ? 'text-[#14532D] font-semibold underline' : ''
                }`}
              >
                Support DietGuard
              </a>
              <button
                type="button"
                onClick={() => handleOpenFeedback('header')}
                className="font-semibold text-[#14532D] hover:underline whitespace-nowrap cursor-pointer"
              >
                Send Feedback
              </button>
            </nav>
          </div>
          <p className="text-[11px] text-[#6B7770]">
            Menu data is an informational guide. Always verify shared fryers, utensils, and recipe updates directly with your server.
          </p>
        </div>
      </footer>

      <DietaryRulesModal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
        profile={profile}
      />

      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
        entryPoint={feedbackEntryPoint}
        initialContext={activeFeedbackContext}
        googleUserEmail={googleUser?.email ?? null}
      />

      <SafetyAcknowledgmentModal
        isOpen={isSafetyGateOpen}
        onCancel={() => {
          pendingSearchRef.current = null;
          setIsSafetyGateOpen(false);
        }}
        onAcknowledge={handleAcknowledgeSafety}
      />

      <SavedRestaurantsDrawer
        isOpen={isSavedDrawerOpen}
        initialTab={savedDrawerTab}
        onClose={() => setIsSavedDrawerOpen(false)}
        savedRestaurants={savedRestaurants}
        savedDishes={savedDishes}
        onInspectSaved={handleInspectSavedRestaurant}
        onInspectSavedDish={handleInspectSavedDish}
        onRemoveSaved={handleRemoveSavedRestaurant}
        onRemoveSavedDish={handleRemoveSavedDish}
        googleUserEmail={googleUser?.email ?? null}
        googleUserName={googleUser?.displayName ?? null}
        isAuthBusy={isAuthBusy}
        isSyncing={isSyncingSaved}
        authError={authError}
        onSignIn={() => void handleSignInWithGoogle()}
        onSignOut={() => void handleSignOutToGuest()}
      />

      {isAdmin && googleUser?.email ? (
        <AdminInsightsModal
          isOpen={isAdminModalOpen}
          onClose={() => setIsAdminModalOpen(false)}
          adminEmail={googleUser.email}
        />
      ) : null}

      <WelcomeSyncModal
        isOpen={isAuthChecked && !googleUser && !welcomeDismissed && !activeLegalPage}
        isAuthBusy={isAuthBusy}
        authError={authError}
        onSignIn={() => void handleSignInWithGoogle()}
        onContinueGuest={handleDismissWelcomeModal}
      />

      {/* Gentle First-Time Save Prompt for Guest Users */}
      {!googleUser && firstSavePromptName ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-5 z-40 w-[calc(100%-2rem)] max-w-sm bg-white border border-[#B8D4BE] rounded-xl shadow-xl p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-[#F3F8F4] border border-[#B8D4BE] flex items-center justify-center shrink-0 mt-0.5">
                <Bookmark className="w-3.5 h-3.5 fill-[#14532D] text-[#14532D]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#141B17] leading-snug">
                  Saved &ldquo;{firstSavePromptName}&rdquo; on this device
                </p>
                <p className="text-xs text-[#4A554E] mt-1 leading-relaxed">
                  Want to sign in with Google to sync your saved restaurants &amp; dishes across phone &amp; computer, or keep them on this device?
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDismissFirstSavePrompt}
              aria-label="Dismiss save sync prompt"
              className="p-1 text-[#78857D] hover:text-[#141B17] rounded-md cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleSignInWithGoogle()}
              disabled={isAuthBusy}
              className="flex-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg cursor-pointer disabled:opacity-50 transition-colors"
            >
              {isAuthBusy ? 'Signing in…' : 'Sign in to Sync'}
            </button>
            <button
              type="button"
              onClick={handleDismissFirstSavePrompt}
              className="px-3 py-1.5 text-xs font-medium text-[#3C4A42] bg-[#FAFBF9] border border-[#D4DCD5] hover:border-[#14532D] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
            >
              Keep on this device
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );

  if (!MAPS_API_KEY) {
    return appShell;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      language="en"
      region="US"
      onError={(err) => {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (/429|RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|OverQuotaMapError|QuotaExceeded/i.test(msg)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      }}
    >
      {appShell}
    </APIProvider>
  );
}
