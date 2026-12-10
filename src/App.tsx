import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AlertCircle, Bookmark, RefreshCw, X } from 'lucide-react';
import { AdminInsightsModal } from './components/AdminInsightsModal';
import { DietaryRulesModal } from './components/DietaryRulesModal';
import { DietProfileBar } from './components/DietProfileBar';
import {
  ResultViews,
  type SaveDishCandidate,
  type SaveRestaurantCandidate,
} from './components/ResultViews';
import { SafetyAcknowledgmentModal } from './components/SafetyAcknowledgmentModal';
import { SavedRestaurantsDrawer } from './components/SavedRestaurantsDrawer';
import { SearchWorkspace } from './components/SearchWorkspace';
import { TopNavHeader } from './components/TopNavHeader';
import { WelcomeSyncModal } from './components/WelcomeSyncModal';
import {
  buildCandidateMenuIds,
  evaluateTaggedMenu,
} from './lib/dietEvaluator';
import {
  auth,
  isAdminUser,
  isVerifiedGoogleUser,
  signInWithGoogle,
  signOutToGuest,
} from './lib/firebase';
import {
  getCachedRestaurantMenu,
  saveCachedRestaurantMenu,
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
import { logSearchActivity } from './lib/searchLogs';
import { upsertUserProfile } from './lib/userProfiles';
import type {
  AreaContext,
  CachedRestaurantMenu,
  CityExploreResponse,
  DietaryProfile,
  FoodSearchResponse,
  GroundingLink,
  LatLngPoint,
  RestaurantSearchResponse,
  SavedDish,
  SavedRestaurant,
  SearchMode,
  SelectedBranch,
} from './types';

type AnySearchResult =
  | FoodSearchResponse
  | RestaurantSearchResponse
  | CityExploreResponse;

const MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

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

export default function App() {
  const [profile, setProfile] = useState<DietaryProfile>({
    diet: null,
    allergens: [],
    dairyFree: false,
    customAllergens: [],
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dietSelectionError, setDietSelectionError] = useState(false);
  const [result, setResult] = useState<AnySearchResult | null>(null);
  const [lastSearchedProfileKey, setLastSearchedProfileKey] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  // Active ingredient-tagged restaurant menu for zero-call instant re-filtering & Firestore cache saves
  const [activeTaggedMenu, setActiveTaggedMenu] = useState<CachedRestaurantMenu | null>(null);
  const [activeRestaurantLinks, setActiveRestaurantLinks] = useState<GroundingLink[]>([]);
  const [activeCacheSource, setActiveCacheSource] = useState<'firestore' | 'live'>('live');
  const [cacheSaveState, setCacheSaveState] = useState<'idle' | 'saved'>('idle');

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
        ])
          .then(([mergedRestaurants, mergedDishes]) => {
            if (!active) return;
            setSavedRestaurants(mergedRestaurants);
            setSavedDishes(mergedDishes);
            void upsertUserProfile(
              user,
              mergedRestaurants.length,
              mergedDishes.length,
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
        forceRefresh?: boolean;
        skipSafetyCheck?: boolean;
      },
    ) => {
      if (isLoading) return;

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
      setErrorMsg(null);

      try {
        // Cache-first lookup in shared Firebase Firestore before calling Gemini for Restaurant Audits
        if (modeToRun === 'restaurant' && !overrides?.forceRefresh) {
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
            });
            setIsLoading(false);
            return;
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
              }
            : modeToRun === 'restaurant'
              ? {
                  restaurantName: targetRestaurant,
                  city: targetCity || undefined,
                  latLng: effectiveLatLng,
                  selectedBranch: activeBranch ?? undefined,
                  profile: activeProfile,
                  forceRefresh: Boolean(overrides?.forceRefresh),
                }
              : {
                  city: targetCity,
                  cuisine: targetCuisine || undefined,
                  latLng: effectiveLatLng,
                  profile: activeProfile,
                };

        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

        const data = (await response.json()) as AnySearchResult & { error?: string };
        if (!response.ok) {
          throw new Error(data.error || 'Search request failed. Please try again.');
        }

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

        void logSearchActivity({
          mode: modeToRun,
          queryText: loggedQueryText,
          city: loggedCity,
          diet: activeProfile.diet,
          dairyFree: activeProfile.dairyFree,
          allergens: activeProfile.allergens,
          customAllergens: activeProfile.customAllergens,
          source: 'live',
        });
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Unable to fetch grounded restaurant data right now.',
        );
      } finally {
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

  const handleInspectRestaurant = (name: string, targetCity: string) => {
    setActiveMode('restaurant');
    setSelectedBranch(null);
    setRestaurantName(name);
    setManualAreaCity(targetCity);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    void runSearch('restaurant', {
      restaurant: name,
      cityVal: targetCity,
      branch: null,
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

  const handleAcknowledgeSafety = () => {
    safetyAcknowledgedRef.current = true;
    writeStorageFlag(SAFETY_ACK_KEY);
    setIsSafetyGateOpen(false);
    const pending = pendingSearchRef.current;
    pendingSearchRef.current = null;
    if (pending) {
      void runSearch(pending.mode, {
        ...pending.overrides,
        skipSafetyCheck: true,
      });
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
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenRules={() => setIsRulesModalOpen(true)}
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

      <DietProfileBar
        profile={profile}
        onChangeProfile={(next) => {
          setProfile(next);
          if (next.diet) {
            setDietSelectionError(false);
            setErrorMsg((prev) =>
              prev?.includes('select a diet profile') ? null : prev,
            );
          }
        }}
        onOpenRules={() => setIsRulesModalOpen(true)}
        highlightDietSelection={dietSelectionError}
      />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        <SearchWorkspace
          activeMode={activeMode}
          onChangeMode={setActiveMode}
          diet={profile.diet}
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
                <p className="font-semibold">Search could not be completed</p>
                <p className="text-xs mt-0.5">{errorMsg}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void runSearch(activeMode)}
              disabled={isLoading}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#991B1B] bg-white border border-[#FCA5A5] rounded-lg hover:bg-[#FEE2E2] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry Search
            </button>
          </div>
        ) : null}

        {/* Loading Skeleton */}
        {isLoading ? (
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

        {/* Grounded Results */}
        {!isLoading && result ? (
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
            cacheSaveState={cacheSaveState}
            savedRestaurantIds={savedRestaurantIds}
            onToggleSaveRestaurant={handleToggleSaveRestaurant}
          />
        ) : null}
      </main>

      <footer className="border-t border-[#E4E7E4] bg-white py-5 px-4 sm:px-6 mt-auto">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[#55635B]">
          <span>DietGuard — Verified Dietary &amp; Allergen Menu Screening</span>
          <span>
            Always verify shared fryers, utensils, and recipe updates directly with your server.
          </span>
        </div>
      </footer>

      <DietaryRulesModal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
        profile={profile}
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
        isOpen={isAuthChecked && !googleUser && !welcomeDismissed}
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
