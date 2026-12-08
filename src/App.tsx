import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { DietaryRulesModal } from './components/DietaryRulesModal';
import { DietProfileBar } from './components/DietProfileBar';
import { PreOrderSafetyModal } from './components/PreOrderSafetyModal';
import { ResultViews } from './components/ResultViews';
import { SearchWorkspace } from './components/SearchWorkspace';
import { TopNavHeader } from './components/TopNavHeader';
import {
  buildCandidateMenuIds,
  evaluateTaggedMenu,
} from './lib/dietEvaluator';
import {
  getCachedRestaurantMenu,
  saveCachedRestaurantMenu,
} from './lib/menuCache';
import type {
  AreaContext,
  CachedRestaurantMenu,
  CityExploreResponse,
  DietaryProfile,
  FoodSearchResponse,
  GroundingLink,
  LatLngPoint,
  RestaurantSearchResponse,
  SearchMode,
  SelectedBranch,
  SelectedDish,
} from './types';

type AnySearchResult =
  | FoodSearchResponse
  | RestaurantSearchResponse
  | CityExploreResponse;

const MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

export default function App() {
  const [profile, setProfile] = useState<DietaryProfile>({
    diet: null,
    allergens: [],
    dairyFree: false,
    customAllergens: [],
  });

  const [activeMode, setActiveMode] = useState<SearchMode>('food');
  const [foodItem, setFoodItem] = useState('Pesto Pasta');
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

  const [selectedDishes, setSelectedDishes] = useState<SelectedDish[]>([]);
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);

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

  const handleToggleDish = (dish: SelectedDish) => {
    setSelectedDishes((prev) => {
      const exists = prev.some((d) => d.id === dish.id);
      if (exists) {
        return prev.filter((d) => d.id !== dish.id);
      }
      return [...prev, dish];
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
        onOpenOrderModal={() => setIsOrderModalOpen(true)}
        selectedCount={selectedDishes.length}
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
            selectedDishes={selectedDishes}
            onToggleDish={handleToggleDish}
            onInspectRestaurant={handleInspectRestaurant}
            onOpenOrderModal={() => setIsOrderModalOpen(true)}
            onRefreshLiveMenu={handleRefreshLiveMenu}
            cacheSaveState={cacheSaveState}
          />
        ) : null}
      </main>

      {/* Bottom Selection Bar when 1+ dishes selected */}
      {selectedDishes.length > 0 ? (
        <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur-md border-t border-[#DCE2DD] py-3 px-4 sm:px-6">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
            <p className="text-xs sm:text-sm text-[#3C4A42]">
              <strong className="font-semibold text-[#141B17] tabular-nums">
                {selectedDishes.length}
              </strong>{' '}
              dish{selectedDishes.length === 1 ? '' : 'es'} ready for your Pre-Order Safety Gate
            </p>
            <button
              type="button"
              onClick={() => setIsOrderModalOpen(true)}
              className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Select Dishes to Order ({selectedDishes.length})
            </button>
          </div>
        </div>
      ) : null}

      <footer className="border-t border-[#E4E7E4] bg-white py-5 px-4 sm:px-6 mt-auto">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[#55635B]">
          <span>DietGuard — Verified Dietary &amp; Allergen Menu Screening</span>
          <span>
            Always verify shared fryers, utensils, and recipe updates directly with your server.
          </span>
        </div>
      </footer>

      <PreOrderSafetyModal
        isOpen={isOrderModalOpen}
        onClose={() => setIsOrderModalOpen(false)}
        profile={profile}
        selectedDishes={selectedDishes}
        onRemoveDish={(id) =>
          setSelectedDishes((prev) => prev.filter((d) => d.id !== id))
        }
        onClearAll={() => setSelectedDishes([])}
      />

      <DietaryRulesModal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
        profile={profile}
      />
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
