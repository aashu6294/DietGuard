import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  Ban,
  BookOpen,
  Camera,
  CheckCircle2,
  Compass,
  Loader2,
  LocateFixed,
  MapPin,
  Search,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  isQuotaExceededError,
  useAutocompleteSuggestions,
} from '../hooks/useAutocompleteSuggestions';
import type { PreparedMenuPhoto } from '../lib/imageCompression';
import {
  ALLERGEN_OPTIONS,
  DIET_DEFINITIONS,
  type AreaContext,
  type CachedRestaurantMenu,
  type DietaryProfile,
  type DietType,
  type LatLngPoint,
  type SearchMode,
  type SelectedBranch,
} from '../types';
import { BranchAutocompleteField } from './BranchAutocompleteField';
import { MenuScanPanel } from './MenuScanPanel';

interface SearchWorkspaceProps {
  activeMode: SearchMode;
  onChangeMode: (mode: SearchMode) => void;
  diet: DietType | null;
  profile: DietaryProfile;
  onSelectDiet: (diet: DietType) => void;
  onOpenRules: () => void;
  foodItem: string;
  onChangeFoodItem: (value: string) => void;
  restaurantName: string;
  onChangeRestaurantName: (value: string) => void;
  city: string;
  onChangeCity: (value: string) => void;
  onSelectCity: (cityLabel: string, latLng?: LatLngPoint) => void;
  cityAutoDetected: boolean;
  cityCuisine: string;
  onChangeCityCuisine: (value: string) => void;
  areaContext: AreaContext;
  manualAreaCity: string;
  onChangeManualAreaCity: (value: string) => void;
  onResetAutoArea: () => void;
  selectedBranch: SelectedBranch | null;
  onSelectBranch: (branch: SelectedBranch | null, runImmediately?: boolean) => void;
  hasGpsCoords: boolean;
  onUseLocation: () => void;
  isLocating: boolean;
  isLoading: boolean;
  mapsAvailable: boolean;
  onSubmitSearch: () => void;
  onQuickPreset: (mode: SearchMode, primary: string, cityVal?: string) => void;
  showIntroPanel: boolean;
  scanPhotos: PreparedMenuPhoto[];
  onChangeScanPhotos: (photos: PreparedMenuPhoto[]) => void;
  onScanMenu: () => void;
  onLoadExistingCachedMenu: (menu: CachedRestaurantMenu) => void;
}

const TABS: {
  id: SearchMode;
  label: string;
  tagline: string;
  icon: typeof Search;
}[] = [
  {
    id: 'food',
    label: 'Search by Food Item',
    tagline: 'Craving a specific dish? Find nearby spots serving safe or modifiable versions.',
    icon: UtensilsCrossed,
  },
  {
    id: 'restaurant',
    label: 'Search by Restaurant',
    tagline: 'Have a place in mind? View full dish-by-dish menu details & kitchen tweaks.',
    icon: Store,
  },
  {
    id: 'city',
    label: 'Explore by City',
    tagline: 'Deciding where to eat? Compare 12+ local kitchens by Ready, Tweaks, and Avoid counts.',
    icon: Compass,
  },
  {
    id: 'scan',
    label: 'Scan Menu',
    tagline: 'At the table? Snap 1–4 photos of the physical menu for instant dish verdicts.',
    icon: Camera,
  },
];

const PRESET_CUISINES = [
  'Indian',
  'Italian',
  'Mexican',
  'Thai',
  'Mediterranean',
  'Chinese / Asian',
  'American',
  'Middle Eastern',
  'Japanese',
];

const QUICK_DIET_SUMMARIES: {
  id: DietType;
  included: string;
  excluded: string;
}[] = [
  {
    id: 'lacto-ovo-vegetarian',
    included: 'Dairy, eggs, vegetables & grains',
    excluded: 'Meat, poultry, fish, gelatin & animal rennet',
  },
  {
    id: 'lacto-vegetarian',
    included: 'Dairy (milk, paneer, ghee), veg & grains',
    excluded: 'Eggs, meat, fish, gelatin & animal rennet',
  },
  {
    id: 'swaminarayan',
    included: 'Dairy, potatoes, carrots, ginger & spices',
    excluded: 'Onion, garlic, alliums, eggs, meat & alcohol',
  },
  {
    id: 'jain',
    included: 'Above-ground veg, lentils, beans & dairy',
    excluded: 'Root veg (potato, carrot, ginger), onion, garlic & honey',
  },
];

function formatDistance(meters?: number | null): string | null {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return null;
  const miles = meters / 1609.344;
  if (miles < 0.1) {
    const feet = Math.round(meters * 3.28084);
    return `${feet} ft`;
  }
  return `${miles.toFixed(1)} mi`;
}

interface RestaurantAutocompleteInputProps {
  value: string;
  onChangeValue: (val: string) => void;
  biasLatLng?: LatLngPoint;
  selectedBranch: SelectedBranch | null;
  onSelectBranch: (branch: SelectedBranch | null, runImmediately?: boolean) => void;
  isLoadingSearch: boolean;
}

function RestaurantAutocompleteInput({
  value,
  onChangeValue,
  biasLatLng,
  selectedBranch,
  onSelectBranch,
  isLoadingSearch,
}: RestaurantAutocompleteInputProps) {
  const placesLib = useMapsLibrary('places');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [autocompleteEnabled, setAutocompleteEnabled] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [isPickingBranch, setIsPickingBranch] = useState(false);

  const lat = biasLatLng?.latitude;
  const lng = biasLatLng?.longitude;

  const autocompleteOptions = useMemo<Partial<google.maps.places.AutocompleteRequest>>(() => {
    const opts: Partial<google.maps.places.AutocompleteRequest> = {
      includedPrimaryTypes: ['restaurant'],
    };
    if (typeof lat === 'number' && typeof lng === 'number') {
      const origin = { lat, lng };
      opts.origin = origin;
      opts.locationBias = { center: origin, radius: 40000 };
    }
    return opts;
  }, [lat, lng]);

  const { suggestions, isLoading: isFetchingSuggestions, error, retry, resetSession } =
    useAutocompleteSuggestions(value, autocompleteOptions, autocompleteEnabled);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [suggestions]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handlePickSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      const pred = suggestion.placePrediction;
      if (!pred) return;

      const fallbackName = pred.mainText?.text || pred.text.text;
      const fallbackAddress = pred.secondaryText?.text || '';

      setAutocompleteEnabled(false);
      setIsDropdownOpen(false);

      if (!placesLib) {
        resetSession();
        onSelectBranch(
          {
            name: fallbackName,
            formattedAddress: fallbackAddress,
            placeId: pred.placeId,
          },
          true,
        );
        return;
      }

      setIsPickingBranch(true);
      try {
        const place = pred.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location'],
        });

        const branchLat = place.location?.lat();
        const branchLng = place.location?.lng();
        const branch: SelectedBranch = {
          name: place.displayName || fallbackName,
          formattedAddress: place.formattedAddress || fallbackAddress,
          latLng:
            typeof branchLat === 'number' && typeof branchLng === 'number'
              ? { latitude: branchLat, longitude: branchLng }
              : undefined,
          placeId: pred.placeId,
        };

        resetSession();
        onSelectBranch(branch, true);
      } catch (err: unknown) {
        if (isQuotaExceededError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        resetSession();
        onSelectBranch(
          {
            name: fallbackName,
            formattedAddress: fallbackAddress,
            placeId: pred.placeId,
          },
          true,
        );
      } finally {
        setIsPickingBranch(false);
      }
    },
    [placesLib, onSelectBranch, resetSession],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!isDropdownOpen || suggestions.length === 0) {
      if (e.key === 'Escape') {
        setIsDropdownOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1 < suggestions.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Enter' && highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      e.preventDefault();
      void handlePickSuggestion(suggestions[highlightedIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsDropdownOpen(false);
    }
  };

  const showDropdown =
    isDropdownOpen &&
    value.trim().length >= 2 &&
    (isFetchingSuggestions || suggestions.length > 0 || Boolean(error));

  return (
    <div ref={containerRef} className="relative">
      <Store
        className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      />
      <input
        id="restaurant-name-input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
        aria-controls="restaurant-branch-listbox"
        aria-activedescendant={
          highlightedIndex >= 0 ? `restaurant-branch-option-${highlightedIndex}` : undefined
        }
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChangeValue(next);
          if (selectedBranch) {
            onSelectBranch(null, false);
          }
          setAutocompleteEnabled(next.trim().length >= 2);
          setIsDropdownOpen(next.trim().length >= 2);
        }}
        onFocus={() => {
          if (value.trim().length >= 2 && !selectedBranch) {
            setAutocompleteEnabled(true);
            setIsDropdownOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
        placeholder="Start typing a restaurant name (e.g., Olive Garden, Saravana Bhavan)"
        autoComplete="off"
        required
        className="w-full pl-9 pr-9 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
      />

      {(isFetchingSuggestions || isPickingBranch) && !isLoadingSearch ? (
        <Loader2
          className="w-4 h-4 text-[#14532D] animate-spin absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
      ) : value ? (
        <button
          type="button"
          onClick={() => {
            onChangeValue('');
            onSelectBranch(null, false);
            resetSession();
            setAutocompleteEnabled(false);
            setIsDropdownOpen(false);
          }}
          aria-label="Clear restaurant name"
          className="p-1 text-[#78857D] hover:text-[#141B17] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      ) : null}

      {showDropdown ? (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-[#D4DCD5] rounded-xl shadow-lg overflow-hidden">
          {error ? (
            <div
              role="alert"
              className="px-4 py-3 text-xs text-[#78350F] bg-[#FFFBEB] flex items-center justify-between gap-3"
            >
              <span>Could not load nearby branches right now. You can still submit directly.</span>
              <button
                type="button"
                onClick={retry}
                className="font-semibold underline text-[#14532D] shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : null}

          {isFetchingSuggestions && suggestions.length === 0 ? (
            <div className="px-4 py-3 text-xs text-[#55635B] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14532D]" aria-hidden="true" />
              <span>Finding nearby branches...</span>
            </div>
          ) : null}

          {suggestions.length > 0 ? (
            <ul
              id="restaurant-branch-listbox"
              role="listbox"
              aria-label="Nearby restaurant branches"
              className="divide-y divide-[#EDF0ED] max-h-72 overflow-y-auto"
            >
              {suggestions.map((suggestion, index) => {
                const pred = suggestion.placePrediction;
                if (!pred) return null;
                const mainText = pred.mainText?.text || pred.text.text;
                const secondaryText = pred.secondaryText?.text || '';
                const distanceLabel = formatDistance(pred.distanceMeters);
                const isHighlighted = index === highlightedIndex;

                return (
                  <li
                    key={pred.placeId || `${mainText}-${index}`}
                    id={`restaurant-branch-option-${index}`}
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void handlePickSuggestion(suggestion);
                    }}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    className={`min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      isHighlighted ? 'bg-[#F3F8F4]' : 'hover:bg-[#FAFBF9]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#141B17] truncate">
                        {mainText}
                      </p>
                      {secondaryText ? (
                        <p className="text-xs text-[#55635B] truncate mt-0.5">{secondaryText}</p>
                      ) : null}
                    </div>
                    {distanceLabel ? (
                      <span className="text-xs font-medium text-[#14532D] tabular-nums shrink-0">
                        {distanceLabel}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface CityAutocompleteInputProps {
  value: string;
  onChangeValue: (val: string) => void;
  onSelectCity: (cityLabel: string, latLng?: LatLngPoint) => void;
  isLoadingSearch: boolean;
}

function CityAutocompleteInput({
  value,
  onChangeValue,
  onSelectCity,
  isLoadingSearch,
}: CityAutocompleteInputProps) {
  const placesLib = useMapsLibrary('places');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [autocompleteEnabled, setAutocompleteEnabled] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [isPickingCity, setIsPickingCity] = useState(false);

  const autocompleteOptions = useMemo<Partial<google.maps.places.AutocompleteRequest>>(
    () => ({
      includedPrimaryTypes: ['(regions)'],
    }),
    [],
  );

  const { suggestions, isLoading: isFetchingSuggestions, error, retry, resetSession } =
    useAutocompleteSuggestions(value, autocompleteOptions, autocompleteEnabled);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [suggestions]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handlePickSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      const pred = suggestion.placePrediction;
      if (!pred) return;

      const cleanLabel = pred.text.text.replace(/,\s*USA$/i, '').trim();

      setAutocompleteEnabled(false);
      setIsDropdownOpen(false);

      if (!placesLib) {
        resetSession();
        onSelectCity(cleanLabel, undefined);
        return;
      }

      setIsPickingCity(true);
      try {
        const place = pred.toPlace();
        await place.fetchFields({ fields: ['location'] });
        const lat = place.location?.lat();
        const lng = place.location?.lng();
        const coords =
          typeof lat === 'number' && typeof lng === 'number'
            ? { latitude: lat, longitude: lng }
            : undefined;
        resetSession();
        onSelectCity(cleanLabel, coords);
      } catch (err: unknown) {
        if (isQuotaExceededError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        resetSession();
        onSelectCity(cleanLabel, undefined);
      } finally {
        setIsPickingCity(false);
      }
    },
    [placesLib, onSelectCity, resetSession],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!isDropdownOpen || suggestions.length === 0) {
      if (e.key === 'Escape') {
        setIsDropdownOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1 < suggestions.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Enter' && highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      e.preventDefault();
      void handlePickSuggestion(suggestions[highlightedIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsDropdownOpen(false);
    }
  };

  const showDropdown =
    isDropdownOpen &&
    value.trim().length >= 2 &&
    (isFetchingSuggestions || suggestions.length > 0 || Boolean(error));

  return (
    <div ref={containerRef} className="relative flex-1">
      <MapPin
        className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      />
      <input
        id="city-zip-input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
        aria-controls="city-suggestions-listbox"
        aria-activedescendant={
          highlightedIndex >= 0 ? `city-suggestion-option-${highlightedIndex}` : undefined
        }
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChangeValue(next);
          setAutocompleteEnabled(next.trim().length >= 2);
          setIsDropdownOpen(next.trim().length >= 2);
        }}
        onFocus={() => {
          if (value.trim().length >= 2 && autocompleteEnabled) {
            setIsDropdownOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
        placeholder="Start typing a city or zip code..."
        autoComplete="off"
        required
        className="w-full pl-9 pr-9 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
      />

      {(isFetchingSuggestions || isPickingCity) && !isLoadingSearch ? (
        <Loader2
          className="w-4 h-4 text-[#14532D] animate-spin absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
      ) : value ? (
        <button
          type="button"
          onClick={() => {
            onChangeValue('');
            resetSession();
            setAutocompleteEnabled(false);
            setIsDropdownOpen(false);
          }}
          aria-label="Clear city or zip code"
          className="p-1 text-[#78857D] hover:text-[#141B17] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      ) : null}

      {showDropdown ? (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-[#D4DCD5] rounded-xl shadow-lg overflow-hidden">
          {error ? (
            <div
              role="alert"
              className="px-4 py-3 text-xs text-[#78350F] bg-[#FFFBEB] flex items-center justify-between gap-3"
            >
              <span>Could not load city suggestions right now. You can still submit directly.</span>
              <button
                type="button"
                onClick={retry}
                className="font-semibold underline text-[#14532D] shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : null}

          {isFetchingSuggestions && suggestions.length === 0 ? (
            <div className="px-4 py-3 text-xs text-[#55635B] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14532D]" aria-hidden="true" />
              <span>Finding matching cities...</span>
            </div>
          ) : null}

          {suggestions.length > 0 ? (
            <ul
              id="city-suggestions-listbox"
              role="listbox"
              aria-label="Matching cities and zip codes"
              className="divide-y divide-[#EDF0ED] max-h-64 overflow-y-auto"
            >
              {suggestions.map((suggestion, index) => {
                const pred = suggestion.placePrediction;
                if (!pred) return null;
                const mainText = pred.mainText?.text || pred.text.text;
                const secondaryText = (pred.secondaryText?.text || '').replace(/,\s*USA$/i, '');
                const isHighlighted = index === highlightedIndex;

                return (
                  <li
                    key={pred.placeId || `${mainText}-${index}`}
                    id={`city-suggestion-option-${index}`}
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void handlePickSuggestion(suggestion);
                    }}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    className={`min-h-[42px] px-4 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                      isHighlighted ? 'bg-[#F3F8F4]' : 'hover:bg-[#FAFBF9]'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#14532D] shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#141B17] truncate">
                        {mainText}
                      </p>
                      {secondaryText ? (
                        <p className="text-xs text-[#55635B] truncate">{secondaryText}</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SearchWorkspace({
  activeMode,
  onChangeMode,
  diet,
  profile,
  onSelectDiet,
  onOpenRules,
  foodItem,
  onChangeFoodItem,
  restaurantName,
  onChangeRestaurantName,
  city,
  onChangeCity,
  onSelectCity,
  cityAutoDetected,
  cityCuisine,
  onChangeCityCuisine,
  areaContext,
  manualAreaCity,
  onChangeManualAreaCity,
  onResetAutoArea,
  selectedBranch,
  onSelectBranch,
  hasGpsCoords,
  onUseLocation,
  isLocating,
  isLoading,
  mapsAvailable,
  onSubmitSearch,
  onQuickPreset,
  showIntroPanel,
  scanPhotos,
  onChangeScanPhotos,
  onScanMenu,
  onLoadExistingCachedMenu,
}: SearchWorkspaceProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [isEditingArea, setIsEditingArea] = useState(false);
  const [isCustomCuisine, setIsCustomCuisine] = useState(false);

  const selectCuisineValue = isCustomCuisine
    ? '__custom__'
    : PRESET_CUISINES.includes(cityCuisine)
      ? cityCuisine
      : cityCuisine.trim()
        ? '__custom__'
        : '';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmitSearch();
  };

  const dietDef = diet ? DIET_DEFINITIONS[diet] : null;
  const activeExclusionLabels = [
    ...(profile.dairyFree ? ['All Dairy (milk, butter, ghee, paneer, cheese)'] : []),
    ...profile.allergens.map(
      (id) => ALLERGEN_OPTIONS.find((opt) => opt.id === id)?.label || id,
    ),
    ...profile.customAllergens,
  ];

  const effectiveAreaLabel = manualAreaCity.trim() || areaContext.label;
  const effectiveAreaSourceNote = manualAreaCity.trim()
    ? 'Custom area'
    : areaContext.source === 'gps'
      ? 'GPS'
      : areaContext.source === 'auto'
        ? 'Auto-detected'
        : 'Default';

  const autocompleteBiasLatLng = manualAreaCity.trim()
    ? hasGpsCoords
      ? areaContext.latLng
      : undefined
    : areaContext.latLng;

  return (
    <div className="space-y-8">
      {/* Main Search Card */}
      <section className="bg-white border border-[#DCE2DD] rounded-xl p-5 sm:p-7">
        <div className="mb-5">
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#141B17] tracking-tight">
            Order safely without reading every menu line by line.
          </h1>
          <p className="text-sm sm:text-base text-[#4A554E] mt-1.5 max-w-2xl">
            Every restaurant audit screens ingredients, sauces, broths, and cooking prep against the rules below.
          </p>
        </div>

        {/* Highlighted Diet Rules Panel (Included vs. Not Included) */}
        <div
          id="diet-rules-overview"
          className="mb-5 rounded-xl bg-[#FAFBF9] border border-[#DCE2DD] p-4 sm:p-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <BookOpen className="w-4 h-4 text-[#14532D] shrink-0" aria-hidden="true" />
                <h2 className="text-sm sm:text-base font-semibold text-[#141B17]">
                  {dietDef
                    ? `Diet Rules · ${dietDef.label}`
                    : 'Diet Rules · What Is Included & Not Included'}
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-[#4A554E] mt-1">
                {dietDef
                  ? dietDef.shortDescription
                  : 'Click a diet below (or in the profile table above) to filter dishes by what is allowed and blocked.'}
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenRules}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{dietDef ? 'Compare All 4 Diet Rules' : 'View Full Diet Rules'}</span>
            </button>
          </div>

          {dietDef ? (
            <div className="mt-4 pt-4 border-t border-[#E4E7E4] grid grid-cols-1 md:grid-cols-2 gap-4 text-xs sm:text-sm">
              <div>
                <p className="font-semibold text-[#15803D] flex items-center gap-1.5 mb-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Included / Allowed</span>
                </p>
                <ul className="space-y-1.5 text-[#3C4A42] list-disc pl-4">
                  {dietDef.allowedHighlights.map((item) => (
                    <li key={item}>
                      {profile.dairyFree && /dairy|milk|paneer/i.test(item)
                        ? `${item} (Dairy excluded because Dairy-Free is ON)`
                        : item}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <p className="font-semibold text-[#B91C1C] flex items-center gap-1.5 mb-2">
                  <Ban className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Not Included / Strictly Blocked</span>
                </p>
                <ul className="space-y-1.5 text-[#3C4A42] list-disc pl-4">
                  {dietDef.blockedHighlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                  {activeExclusionLabels.length > 0 ? (
                    <li className="font-semibold text-[#991B1B]">
                      Your extra exclusions: {activeExclusionLabels.join(' · ')}
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
          ) : (
            <div className="mt-4 pt-4 border-t border-[#E4E7E4] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {QUICK_DIET_SUMMARIES.map((summary) => {
                const def = DIET_DEFINITIONS[summary.id];
                return (
                  <button
                    key={summary.id}
                    type="button"
                    onClick={() => onSelectDiet(summary.id)}
                    className="text-left p-3 rounded-lg bg-white border border-[#DCE2DD] hover:border-[#14532D] hover:bg-[#F8FBF9] transition-colors cursor-pointer flex flex-col justify-between gap-2"
                  >
                    <span className="text-xs sm:text-sm font-semibold text-[#141B17]">
                      {def.label}
                    </span>
                    <div className="space-y-1.5 text-[11px] sm:text-xs leading-snug">
                      <p className="text-[#15803D]">
                        <span className="font-semibold">Included:</span>{' '}
                        <span className="text-[#3C4A42]">{summary.included}</span>
                      </p>
                      <p className="text-[#B91C1C]">
                        <span className="font-semibold">Not included:</span>{' '}
                        <span className="text-[#3C4A42]">{summary.excluded}</span>
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Highlighted Write-Up & 4 Interactive Search Options */}
        <div className="mb-5 rounded-xl bg-[#F3F8F4] border border-[#CFE2D3] p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 mb-3">
            <h2 className="text-sm sm:text-base font-semibold text-[#14532D]">
              Choose how you want to search
            </h2>
            <p className="text-xs text-[#3C4A42]">
              Pick one of the four ways below—your diet &amp; allergen rules apply automatically.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Search modes"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeMode(tab.id)}
                  className={`text-left p-3.5 rounded-lg border transition-all duration-150 cursor-pointer flex items-start gap-3 ${
                    active
                      ? 'bg-white border-[#14532D] ring-2 ring-[#14532D]/15 shadow-xs'
                      : 'bg-white/75 border-[#D4E2D7] hover:bg-white hover:border-[#8AB496]'
                  }`}
                >
                  <span
                    className={`mt-0.5 p-2 rounded-lg shrink-0 ${
                      active
                        ? 'bg-[#14532D] text-white'
                        : 'bg-[#E9F2EB] text-[#14532D]'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block text-xs sm:text-sm font-semibold ${
                        active ? 'text-[#14532D]' : 'text-[#141B17]'
                      }`}
                    >
                      {tab.label}
                    </span>
                    <span className="block text-[11px] sm:text-xs text-[#4A554E] mt-0.5 leading-snug">
                      {tab.tagline}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Search Form OR Camera Menu Scan Panel */}
        {activeMode === 'scan' ? (
          <MenuScanPanel
            photos={scanPhotos}
            onChangePhotos={onChangeScanPhotos}
            restaurantName={restaurantName}
            onChangeRestaurantName={onChangeRestaurantName}
            selectedBranch={selectedBranch}
            onSelectBranch={(branch) => onSelectBranch(branch, false)}
            areaContext={areaContext}
            manualAreaCity={manualAreaCity}
            mapsAvailable={mapsAvailable}
            isLoading={isLoading}
            onScanMenu={onScanMenu}
            onLoadExistingCachedMenu={onLoadExistingCachedMenu}
            renderRestaurantPicker={({
              value,
              onChangeValue,
              biasLatLng,
              selectedBranch: pickedBranch,
              onSelectBranch: onPickBranch,
              placeholder,
            }) => (
              <BranchAutocompleteField
                id="scan-restaurant-input"
                value={value}
                onChangeValue={onChangeValue}
                biasLatLng={biasLatLng}
                selectedBranch={pickedBranch}
                onSelectBranch={(b) => onPickBranch(b)}
                mapsAvailable={mapsAvailable}
                isLoadingSearch={isLoading}
                placeholder={placeholder}
                inputBgClass="bg-[#FAFBF9]"
              />
            )}
          />
        ) : (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          {activeMode === 'food' ? (
            <div className="md:col-span-5">
              <label
                htmlFor="food-item-input"
                className="block text-xs font-semibold text-[#3C4A42] mb-1.5"
              >
                Food Item or Dish
              </label>
              <div className="relative">
                <UtensilsCrossed
                  className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="food-item-input"
                  type="text"
                  value={foodItem}
                  onChange={(e) => onChangeFoodItem(e.target.value)}
                  placeholder="e.g., Paneer Tikka, Margherita Pizza, Pad Thai"
                  required
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
                />
              </div>
            </div>
          ) : null}

          {activeMode === 'restaurant' ? (
            <div className="md:col-span-10">
              <label
                htmlFor="restaurant-name-input"
                className="block text-xs font-semibold text-[#3C4A42] mb-1.5"
              >
                Restaurant Name
              </label>
              {mapsAvailable ? (
                <RestaurantAutocompleteInput
                  value={restaurantName}
                  onChangeValue={onChangeRestaurantName}
                  biasLatLng={autocompleteBiasLatLng}
                  selectedBranch={selectedBranch}
                  onSelectBranch={onSelectBranch}
                  isLoadingSearch={isLoading}
                />
              ) : (
                <div className="relative">
                  <Store
                    className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="restaurant-name-input"
                    type="text"
                    value={restaurantName}
                    onChange={(e) => {
                      onChangeRestaurantName(e.target.value);
                      if (selectedBranch) onSelectBranch(null, false);
                    }}
                    placeholder="e.g., Saravana Bhavan, Olive Garden, Dishoom"
                    required
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
                  />
                </div>
              )}
            </div>
          ) : null}

          {activeMode !== 'restaurant' ? (
            <div className="md:col-span-5">
              <label
                htmlFor="city-zip-input"
                className="flex items-center justify-between text-xs font-semibold text-[#3C4A42] mb-1.5"
              >
                <span>City or Zip Code</span>
                {cityAutoDetected && city.trim() ? (
                  <span className="font-normal text-[11px] text-[#14532D]">Auto-detected</span>
                ) : null}
              </label>
              <div className="flex items-stretch gap-2">
                {mapsAvailable ? (
                  <CityAutocompleteInput
                    value={city}
                    onChangeValue={onChangeCity}
                    onSelectCity={onSelectCity}
                    isLoadingSearch={isLoading}
                  />
                ) : (
                  <div className="relative flex-1">
                    <MapPin
                      className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="city-zip-input"
                      type="text"
                      value={city}
                      onChange={(e) => onChangeCity(e.target.value)}
                      placeholder="Start typing a city or zip code..."
                      required
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={onUseLocation}
                  disabled={isLocating}
                  title="Use GPS to detect your current city and nearby restaurants"
                  className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    hasGpsCoords
                      ? 'bg-[#F3F8F4] border-[#14532D] text-[#14532D]'
                      : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#9AA89F] hover:text-[#141B17]'
                  }`}
                >
                  <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {isLocating ? 'Locating...' : hasGpsCoords ? 'GPS Ready' : 'Use GPS'}
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {activeMode === 'city' ? (
            <div className="md:col-span-4">
              <label
                htmlFor="city-cuisine-input"
                className="block text-xs font-semibold text-[#3C4A42] mb-1.5"
              >
                Cuisine <span className="font-normal text-[#78857D]">(Optional)</span>
              </label>
              {selectCuisineValue === '__custom__' ? (
                <div className="relative">
                  <UtensilsCrossed
                    className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="city-cuisine-input"
                    type="text"
                    value={cityCuisine}
                    onChange={(e) => onChangeCityCuisine(e.target.value)}
                    placeholder="e.g., Ethiopian, Greek, South Indian"
                    autoFocus
                    className="w-full pl-9 pr-8 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomCuisine(false);
                      onChangeCityCuisine('');
                    }}
                    aria-label="Back to cuisine list"
                    className="p-1 text-[#78857D] hover:text-[#141B17] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <UtensilsCrossed
                    className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <select
                    id="city-cuisine-input"
                    value={selectCuisineValue}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__custom__') {
                        setIsCustomCuisine(true);
                        onChangeCityCuisine('');
                      } else {
                        setIsCustomCuisine(false);
                        onChangeCityCuisine(val);
                      }
                    }}
                    className="w-full pl-9 pr-8 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] focus:bg-white focus:outline-none focus:border-[#14532D] cursor-pointer"
                  >
                    <option value="">All Cuisines</option>
                    {PRESET_CUISINES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value="__custom__">Other (Type custom cuisine...)</option>
                  </select>
                </div>
              )}
            </div>
          ) : null}

          <div
            className={
              activeMode === 'city' ? 'md:col-span-3 flex items-end' : 'md:col-span-2 flex items-end'
            }
          >
            <button
              type="submit"
              disabled={isLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>{isLoading ? 'Checking...' : 'Find Safe Options'}</span>
            </button>
          </div>
        </form>
        )}

        {/* Inline Unboxed Area Status + Optional Change Area Drawer + Camera Shortcut for Search by Restaurant */}
        {activeMode === 'restaurant' ? (
          <div className="mt-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#55635B]">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
                <span>
                  Nearest to:{' '}
                  <strong className="font-semibold text-[#141B17]">{effectiveAreaLabel}</strong>
                  <span className="text-[#78857D]"> · {effectiveAreaSourceNote}</span>
                </span>
              </span>
              <span aria-hidden="true" className="text-[#C4CEC6]">
                ·
              </span>
              <button
                type="button"
                onClick={() => setIsEditingArea((prev) => !prev)}
                className="font-medium text-[#14532D] underline decoration-[#C4CEC6] underline-offset-4 hover:decoration-[#14532D] cursor-pointer"
              >
                {isEditingArea ? 'Hide area options' : 'Change area'}
              </button>
              <span aria-hidden="true" className="text-[#C4CEC6]">
                ·
              </span>
              <button
                type="button"
                onClick={() => onChangeMode('scan')}
                className="inline-flex items-center gap-1 font-medium text-[#14532D] underline decoration-[#C4CEC6] underline-offset-4 hover:decoration-[#14532D] cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Holding the paper menu? Scan it</span>
              </button>
              {selectedBranch?.formattedAddress ? (
                <>
                  <span aria-hidden="true" className="text-[#C4CEC6]">
                    ·
                  </span>
                  <span className="text-[#3C4A42] truncate max-w-full sm:max-w-md">
                    Branch: {selectedBranch.formattedAddress}
                  </span>
                </>
              ) : null}
            </div>

            {isEditingArea ? (
              <div className="p-3 bg-[#FAFBF9] border border-[#E0E6E1] rounded-lg flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1">
                  <MapPin
                    className="w-3.5 h-3.5 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    aria-label="Override area city or zip code"
                    value={manualAreaCity}
                    onChange={(e) => {
                      onChangeManualAreaCity(e.target.value);
                      if (selectedBranch) onSelectBranch(null, false);
                    }}
                    placeholder="Enter city or zip code to override (e.g., Austin, TX or 08820)"
                    className="w-full pl-8 pr-3 py-2 text-xs sm:text-sm bg-white border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onUseLocation}
                    disabled={isLocating}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      hasGpsCoords
                        ? 'bg-[#F3F8F4] border-[#14532D] text-[#14532D]'
                        : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#9AA89F] hover:text-[#141B17]'
                    }`}
                  >
                    <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isLocating ? 'Locating...' : hasGpsCoords ? 'GPS Ready' : 'Use GPS'}</span>
                  </button>
                  {manualAreaCity.trim() ? (
                    <button
                      type="button"
                      onClick={onResetAutoArea}
                      className="px-2.5 py-2 text-xs font-medium text-[#55635B] hover:text-[#141B17] underline underline-offset-4 cursor-pointer"
                    >
                      Reset
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setIsEditingArea(false)}
                    className="px-3 py-2 text-xs font-semibold text-[#141B17] bg-white border border-[#D4DCD5] rounded-lg hover:bg-[#F1F4F1] cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Quick Examples Row (hidden in Scan Paper Menu mode) */}
        {activeMode !== 'scan' ? (
        <div className="mt-4 pt-3.5 border-t border-[#EDF0ED] flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#55635B]">
          <span className="font-medium text-[#3C4A42]">Try an example:</span>
          {activeMode === 'food' ? (
            <>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onQuickPreset('food', 'Pesto Pasta', 'Jersey City, NJ')}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Pesto Pasta in Jersey City, NJ
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onQuickPreset('food', 'Paneer Tikka', 'Edison, NJ')}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Paneer Tikka in Edison, NJ
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onQuickPreset('food', 'Margherita Pizza', 'Chicago, IL')}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Margherita Pizza in Chicago, IL
              </button>
            </>
          ) : null}

          {activeMode === 'restaurant' ? (
            <>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onQuickPreset('restaurant', 'Saravana Bhavan')}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Saravana Bhavan (Nearest)
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onQuickPreset('restaurant', 'Olive Garden')}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Olive Garden (Nearest)
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onQuickPreset('restaurant', 'True Food Kitchen')}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                True Food Kitchen (Nearest)
              </button>
            </>
          ) : null}

          {activeMode === 'city' ? (
            <>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setIsCustomCuisine(false);
                  onQuickPreset('city', '', 'Edison, NJ');
                }}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Edison, NJ (All Cuisines)
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setIsCustomCuisine(false);
                  onQuickPreset('city', 'Italian', 'Chicago, IL');
                }}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Italian in Chicago, IL
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setIsCustomCuisine(false);
                  onQuickPreset('city', 'Mexican', 'Fremont, CA');
                }}
                className="underline decoration-[#C4CEC6] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Mexican in Fremont, CA
              </button>
            </>
          ) : null}
        </div>
        ) : null}
      </section>

      {/* Editorial Intro Strip before first search */}
      {showIntroPanel ? (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 bg-white border border-[#DCE2DD] rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <p className="text-xs font-semibold text-[#14532D] tracking-wide mb-2">
                Three-Tier Grounded Menu Verification
              </p>
              <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[#141B17]">
                Built for strict vegetarian, allium-free, root-free, and allergen dining.
              </h2>
              <p className="text-sm text-[#4A554E] mt-2 leading-relaxed max-w-prose">
                Every query cross-references real local restaurants with live menu inspection—catching hidden animal rennet, egg wash, onion-garlic bases, potato starch, honey, and shared allergens before you sit down or tap order.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 border-t border-[#E8ECE8]">
              <div>
                <p className="text-sm font-semibold text-[#141B17]">01. Dish Lookup</p>
                <p className="text-xs text-[#55635B] mt-1">
                  Find who serves a safe or modifiable version of a craving nearby.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#141B17]">02. Full Menu Details</p>
                <p className="text-xs text-[#55635B] mt-1">
                  Split any menu into Ready to Order, Order with Tweaks, and Do Not Order.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#141B17]">03. City Ranking</p>
                <p className="text-xs text-[#55635B] mt-1">
                  Compare local kitchens by safe main dish count with Green, Yellow, and Red badges.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl overflow-hidden border border-[#DCE2DD] bg-[#EEF2EE] min-h-[240px]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/satvik_dining_table_1796596118250.jpg"
                alt="Fresh herbs, green pesto bowl, warm flatbread, and roasted peppers on a clean limestone dining table"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full p-6 flex flex-col justify-center items-center text-center bg-gradient-to-br from-[#EEF4EF] to-[#E2EAE4]">
                <UtensilsCrossed className="w-8 h-8 text-[#14532D] mb-2" aria-hidden="true" />
                <p className="font-serif text-lg font-semibold text-[#141B17]">
                  DietGuard
                </p>
                <p className="text-xs text-[#4A554E] mt-1">
                  Live Menu &amp; Ingredient Verification
                </p>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
