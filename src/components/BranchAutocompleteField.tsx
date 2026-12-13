import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Loader2, Store, X } from 'lucide-react';
import {
  isQuotaExceededError,
  useAutocompleteSuggestions,
} from '../hooks/useAutocompleteSuggestions';
import type { LatLngPoint, SelectedBranch } from '../types';

function formatDistance(meters?: number | null): string | null {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return null;
  const miles = meters / 1609.344;
  if (miles < 0.1) {
    const feet = Math.round(meters * 3.28084);
    return `${feet} ft`;
  }
  return `${miles.toFixed(1)} mi`;
}

export interface BranchAutocompleteFieldProps {
  id?: string;
  value: string;
  onChangeValue: (val: string) => void;
  biasLatLng?: LatLngPoint;
  selectedBranch: SelectedBranch | null;
  onSelectBranch: (branch: SelectedBranch | null, runImmediately?: boolean) => void;
  mapsAvailable: boolean;
  isLoadingSearch?: boolean;
  placeholder?: string;
  required?: boolean;
  runImmediatelyOnPick?: boolean;
  inputBgClass?: string;
}

function MapsBranchAutocompleteInner({
  id,
  value,
  onChangeValue,
  biasLatLng,
  selectedBranch,
  onSelectBranch,
  isLoadingSearch = false,
  placeholder = 'Start typing a restaurant name...',
  required = false,
  runImmediatelyOnPick = false,
  inputBgClass = 'bg-white',
}: Omit<BranchAutocompleteFieldProps, 'mapsAvailable'>) {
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
          runImmediatelyOnPick,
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
        onSelectBranch(branch, runImmediatelyOnPick);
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
          runImmediatelyOnPick,
        );
      } finally {
        setIsPickingBranch(false);
      }
    },
    [placesLib, onSelectBranch, resetSession, runImmediatelyOnPick],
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
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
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
        placeholder={placeholder}
        autoComplete="off"
        required={required}
        className={`w-full pl-9 pr-9 py-2.5 text-sm ${inputBgClass} border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]`}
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
              <span>Could not load nearby branches right now. You can still type the name directly.</span>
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
              role="listbox"
              aria-label="Nearby restaurant branches"
              className="divide-y divide-[#EDF0ED] max-h-64 overflow-y-auto"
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
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void handlePickSuggestion(suggestion);
                    }}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    className={`min-h-[42px] px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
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

export function BranchAutocompleteField(props: BranchAutocompleteFieldProps) {
  if (props.mapsAvailable) {
    return <MapsBranchAutocompleteInner {...props} />;
  }

  return (
    <div className="relative">
      <Store
        className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      />
      <input
        id={props.id}
        type="text"
        value={props.value}
        onChange={(e) => {
          props.onChangeValue(e.target.value);
          if (props.selectedBranch) props.onSelectBranch(null, false);
        }}
        placeholder={props.placeholder || 'Type a restaurant name...'}
        required={props.required}
        className={`w-full pl-9 pr-3 py-2.5 text-sm ${props.inputBgClass || 'bg-white'} border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]`}
      />
    </div>
  );
}
