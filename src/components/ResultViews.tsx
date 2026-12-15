import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Bookmark,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  Loader2,
  MapPin,
  MessageSquarePlus,
  RefreshCw,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { toSafeHttpUrl } from '../lib/safeUrl';
import { buildSavedDishId } from '../lib/savedDishes';
import { buildSavedRestaurantId } from '../lib/savedRestaurants';
import type {
  CityExploreResponse,
  FoodSearchResponse,
  GroundingLink,
  RestaurantSearchResponse,
  SavedDish,
  SavedRestaurant,
} from '../types';

type SearchResult =
  | FoodSearchResponse
  | RestaurantSearchResponse
  | CityExploreResponse;

export type SaveRestaurantCandidate = Omit<SavedRestaurant, 'savedAtMs'>;
export type SaveDishCandidate = Omit<SavedDish, 'savedAtMs'>;

interface ResultViewsProps {
  result: SearchResult;
  savedDishIds: Set<string>;
  savedDishCount: number;
  onToggleSaveDish: (dish: SaveDishCandidate) => void;
  onInspectRestaurant: (
    restaurantName: string,
    city: string,
    address?: string,
    mapsUrl?: string,
  ) => void;
  onOpenSavedDishes: () => void;
  onRefreshLiveMenu?: () => void;
  onRefreshSearch?: () => void;
  onScanMorePages?: () => void;
  cacheSaveState?: 'idle' | 'saved';
  savedRestaurantIds: Set<string>;
  onToggleSaveRestaurant: (item: SaveRestaurantCandidate) => void;
  onOpenFeedback: () => void;
  isStreaming?: boolean;
}

function SearchCacheStatusStrip({
  cacheSource,
  cachedAtMs,
  onRefreshSearch,
}: {
  cacheSource?: 'firestore' | 'live';
  cachedAtMs?: number;
  cacheSaveState?: 'idle' | 'saved';
  onRefreshSearch?: () => void;
}) {
  if (cacheSource !== 'firestore') {
    return null;
  }

  return (
    <div className="px-4 py-2.5 rounded-xl bg-white border border-[#DCE2DD] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#4A554E]">
        <span>
          {cachedAtMs
            ? `Menu info updated ${new Date(cachedAtMs).toLocaleDateString()}`
            : 'Recent menu info'}
        </span>
      </div>

      {onRefreshSearch ? (
        <button
          type="button"
          onClick={onRefreshSearch}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <RefreshCw className="w-3 h-3" aria-hidden="true" />
          <span>Refresh Live</span>
        </button>
      ) : null}
    </div>
  );
}

function ResultsFeedbackStrip({
  onOpenFeedback,
}: {
  onOpenFeedback: () => void;
}) {
  return (
    <div className="px-4 py-3.5 rounded-xl bg-[#FAFBF9] border border-[#DCE2DD] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-[#3C4A42]">
        <MessageSquarePlus
          className="w-4 h-4 text-[#14532D] shrink-0 mt-0.5 sm:mt-0"
          aria-hidden="true"
        />
        <span>
          Spotted an ingredient error, missing tweak, or have a suggestion?{' '}
          <span className="text-[#55635B]">
            Your current search details attach automatically.
          </span>
        </span>
      </div>
      <button
        type="button"
        onClick={onOpenFeedback}
        className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
      >
        <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Send Feedback</span>
      </button>
    </div>
  );
}

function GoogleReviewsInline({
  rating,
  reviewCount,
}: {
  rating?: number;
  reviewCount?: number;
}) {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 1 || rating > 5) {
    return null;
  }

  const hasCount =
    typeof reviewCount === 'number' && Number.isFinite(reviewCount) && reviewCount >= 1;

  return (
    <div className="inline-flex items-center gap-1.5 text-xs text-[#4A554E]">
      <Star
        className="w-3.5 h-3.5 fill-[#D97706] text-[#D97706] shrink-0"
        aria-hidden="true"
      />
      <span className="font-semibold text-[#141B17] tabular-nums">
        {rating.toFixed(1)}
      </span>
      <span className="text-[#55635B] tabular-nums">
        {hasCount
          ? `(${Math.round(reviewCount).toLocaleString()} ${Math.round(reviewCount) === 1 ? 'Google review' : 'Google reviews'})`
          : '(Google rating)'}
      </span>
    </div>
  );
}

function StreamingStatusBanner({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="px-4 py-2.5 rounded-xl bg-[#F3F8F4] border border-[#B8D4BE] flex items-center gap-2 text-xs font-medium text-[#14532D]"
    >
      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

type GoogleStarFilter = 0 | 1 | 2 | 3 | 4;
type GoogleReviewCountFilter = 0 | 100 | 500 | 1000;
type GoogleResultSort = 'default' | 'rating' | 'reviews';

const STAR_FILTER_OPTIONS: Array<{ value: GoogleStarFilter; label: string }> = [
  { value: 0, label: 'Any' },
  { value: 1, label: '1★+' },
  { value: 2, label: '2★+' },
  { value: 3, label: '3★+' },
  { value: 4, label: '4★+' },
];

const REVIEW_COUNT_OPTIONS: Array<{ value: GoogleReviewCountFilter; label: string }> = [
  { value: 0, label: 'Any' },
  { value: 100, label: '100+' },
  { value: 500, label: '500+' },
  { value: 1000, label: '1,000+' },
];

function itemHasValidRating(rating?: number): rating is number {
  return typeof rating === 'number' && Number.isFinite(rating) && rating >= 1 && rating <= 5;
}

function itemHasValidReviewCount(count?: number): count is number {
  return typeof count === 'number' && Number.isFinite(count) && count >= 1;
}

function filterAndSortWithGoogle<
  T extends { googleRating?: number; googleReviewCount?: number },
>(
  items: T[],
  minStars: GoogleStarFilter,
  minReviews: GoogleReviewCountFilter,
  sortBy: GoogleResultSort,
  includeUnrated: boolean,
): {
  visible: Array<{ item: T; originalIndex: number }>;
  totalCount: number;
  ratedCount: number;
  unratedHiddenCount: number;
} {
  const totalCount = items.length;
  let ratedCount = 0;
  let unratedHiddenCount = 0;

  const indexed = items.map((item, originalIndex) => ({ item, originalIndex }));

  for (const { item } of indexed) {
    if (itemHasValidRating(item.googleRating)) {
      ratedCount += 1;
    }
  }

  const filterActive = minStars > 0 || minReviews > 0;
  const filtered = filterActive
    ? indexed.filter(({ item }) => {
        const hasStar = itemHasValidRating(item.googleRating);
        const hasReviews = itemHasValidReviewCount(item.googleReviewCount);

        const missingNeededStar = minStars > 0 && !hasStar;
        const missingNeededReviews = minReviews > 0 && !hasReviews;

        if (missingNeededStar || missingNeededReviews) {
          if (includeUnrated) {
            // Still enforce whichever metric IS present
            if (minStars > 0 && hasStar && item.googleRating! < minStars) return false;
            if (minReviews > 0 && hasReviews && item.googleReviewCount! < minReviews) return false;
            return true;
          }
          unratedHiddenCount += 1;
          return false;
        }

        if (minStars > 0 && item.googleRating! < minStars) return false;
        if (minReviews > 0 && item.googleReviewCount! < minReviews) return false;
        return true;
      })
    : indexed;

  if (sortBy === 'default') {
    return { visible: filtered, totalCount, ratedCount, unratedHiddenCount };
  }

  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'rating') {
      const aRating = itemHasValidRating(a.item.googleRating) ? a.item.googleRating : -1;
      const bRating = itemHasValidRating(b.item.googleRating) ? b.item.googleRating : -1;
      if (bRating !== aRating) return bRating - aRating;
      const aRev = itemHasValidReviewCount(a.item.googleReviewCount) ? a.item.googleReviewCount : -1;
      const bRev = itemHasValidReviewCount(b.item.googleReviewCount) ? b.item.googleReviewCount : -1;
      if (bRev !== aRev) return bRev - aRev;
      return a.originalIndex - b.originalIndex;
    }

    const aRev = itemHasValidReviewCount(a.item.googleReviewCount) ? a.item.googleReviewCount : -1;
    const bRev = itemHasValidReviewCount(b.item.googleReviewCount) ? b.item.googleReviewCount : -1;
    if (bRev !== aRev) return bRev - aRev;
    const aRating = itemHasValidRating(a.item.googleRating) ? a.item.googleRating : -1;
    const bRating = itemHasValidRating(b.item.googleRating) ? b.item.googleRating : -1;
    if (bRating !== aRating) return bRating - aRating;
    return a.originalIndex - b.originalIndex;
  });

  return { visible: sorted, totalCount, ratedCount, unratedHiddenCount };
}

function GoogleResultsFilterBar({
  minStars,
  onChangeMinStars,
  minReviews,
  onChangeMinReviews,
  sortBy,
  onChangeSortBy,
  defaultSortLabel,
  totalCount,
  visibleCount,
  ratedCount,
  unratedHiddenCount,
  includeUnrated,
  onToggleIncludeUnrated,
  onResetFilters,
  cacheSource,
  onRefreshSearch,
  isStreaming,
}: {
  minStars: GoogleStarFilter;
  onChangeMinStars: (val: GoogleStarFilter) => void;
  minReviews: GoogleReviewCountFilter;
  onChangeMinReviews: (val: GoogleReviewCountFilter) => void;
  sortBy: GoogleResultSort;
  onChangeSortBy: (val: GoogleResultSort) => void;
  defaultSortLabel: string;
  totalCount: number;
  visibleCount: number;
  ratedCount: number;
  unratedHiddenCount: number;
  includeUnrated: boolean;
  onToggleIncludeUnrated: () => void;
  onResetFilters: () => void;
  cacheSource?: 'firestore' | 'live';
  onRefreshSearch?: () => void;
  isStreaming: boolean;
}) {
  if (totalCount === 0) return null;

  const filterActive = minStars > 0 || minReviews > 0;
  const sortActive = sortBy !== 'default';
  const savedWithoutRatings = cacheSource === 'firestore' && ratedCount === 0;

  return (
    <section
      aria-label="Filter and sort by Google reviews"
      className="bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
          {/* Star Rating Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#3C4A42] whitespace-nowrap">
              Google Stars
            </span>
            <div
              role="group"
              aria-label="Minimum Google star rating"
              className="inline-flex items-center gap-0.5 p-0.5 bg-white border border-[#DCE2DD] rounded-lg"
            >
              {STAR_FILTER_OPTIONS.map((opt) => {
                const active = minStars === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeMinStars(opt.value)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#14532D] text-white font-semibold'
                        : 'text-[#4A554E] hover:text-[#141B17] hover:bg-[#F3F8F4]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Review Count Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#3C4A42] whitespace-nowrap">
              Google Reviews
            </span>
            <div
              role="group"
              aria-label="Minimum Google review count"
              className="inline-flex items-center gap-0.5 p-0.5 bg-white border border-[#DCE2DD] rounded-lg"
            >
              {REVIEW_COUNT_OPTIONS.map((opt) => {
                const active = minReviews === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeMinReviews(opt.value)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#14532D] text-white font-semibold'
                        : 'text-[#4A554E] hover:text-[#141B17] hover:bg-[#F3F8F4]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sort Control */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#3C4A42] whitespace-nowrap">
            Sort
          </span>
          <div
            role="group"
            aria-label="Sort restaurants"
            className="inline-flex items-center gap-0.5 p-0.5 bg-white border border-[#DCE2DD] rounded-lg"
          >
            {(
              [
                { value: 'default', label: defaultSortLabel },
                { value: 'rating', label: 'Top Google Stars' },
                { value: 'reviews', label: 'Most Google Reviews' },
              ] as const
            ).map((opt) => {
              const active = sortBy === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeSortBy(opt.value)}
                  aria-pressed={active}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#14532D] text-white font-semibold'
                      : 'text-[#4A554E] hover:text-[#141B17] hover:bg-[#F3F8F4]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Contextual status / unrated fallback row */}
      {isStreaming ? (
        <p className="text-xs text-[#55635B]">
          Google ratings finalize as each restaurant finishes checking.
        </p>
      ) : savedWithoutRatings ? (
        <div className="pt-2 border-t border-[#E6EBE7] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A554E]">
          <span>
            Google ratings aren&rsquo;t saved on repeat lookups. Run a live refresh to see and filter by Google stars and review counts.
          </span>
          {onRefreshSearch ? (
            <button
              type="button"
              onClick={onRefreshSearch}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              <span>Refresh Live for Google Ratings</span>
            </button>
          ) : null}
        </div>
      ) : filterActive || sortActive ? (
        <div className="pt-2 border-t border-[#E6EBE7] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A554E]">
          <span className="tabular-nums">
            Showing <strong className="font-semibold text-[#141B17]">{visibleCount}</strong> of{' '}
            <strong className="font-semibold text-[#141B17]">{totalCount}</strong>{' '}
            {totalCount === 1 ? 'restaurant' : 'restaurants'}
            {filterActive && unratedHiddenCount > 0
              ? ` · ${unratedHiddenCount} without Google rating/review count hidden`
              : ''}
          </span>

          <div className="flex flex-wrap items-center gap-3">
            {filterActive && (unratedHiddenCount > 0 || includeUnrated) ? (
              <button
                type="button"
                onClick={onToggleIncludeUnrated}
                className="text-xs font-medium text-[#14532D] hover:underline whitespace-nowrap cursor-pointer"
              >
                {includeUnrated ? 'Hide unrated restaurants' : 'Include unrated restaurants'}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onResetFilters}
              className="text-xs font-semibold text-[#3C4A42] hover:text-[#141B17] hover:underline whitespace-nowrap cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function KitchenSafetyReminderStrip() {
  return (
    <div
      role="note"
      className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start sm:items-center gap-2 text-xs text-[#78350F]"
    >
      <AlertTriangle
        className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5 sm:mt-0"
        aria-hidden="true"
      />
      <span>
        <strong className="font-semibold text-[#92400E]">Kitchen safety reminder:</strong>{' '}
        Menu info is a guide—always verify shared fryers, utensils, and recipe changes directly with your server before ordering.
      </span>
    </div>
  );
}

function GroundingSourcesBar({ links }: { links: GroundingLink[] }) {
  const [isOpen, setIsOpen] = useState(false);

  const safeLinks = links
    .map((l) => {
      const safeUri = toSafeHttpUrl(l.uri);
      return safeUri ? { ...l, uri: safeUri } : null;
    })
    .filter((l): l is GroundingLink => l !== null);

  if (!safeLinks.length) return null;

  const mapsLinks = safeLinks.filter((l) => l.source === 'maps');
  const webLinks = safeLinks.filter((l) => l.source === 'web');

  return (
    <aside
      aria-label="Menu and location sources"
      className="pt-1"
    >
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#78857D] hover:text-[#3C4A42] transition-colors cursor-pointer"
      >
        <span>
          Sources ({safeLinks.length}) · Google Maps &amp; web menus
        </span>
        {isOpen ? (
          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        )}
      </button>

      {isOpen ? (
        <div className="mt-2.5 bg-[#FAFBF9] border border-[#E4E7E4] rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {mapsLinks.length > 0 ? (
            <div>
              <p className="font-semibold text-[#3C4A42] mb-2">
                Google Maps ({mapsLinks.length})
              </p>
              <ul className="space-y-1.5">
                {mapsLinks.map((link) => (
                  <li key={link.uri} className="space-y-0.5">
                    <a
                      href={link.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#14532D] hover:underline"
                    >
                      <span>{link.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                    {link.snippet ? (
                      <p className="text-[#55635B] line-clamp-2">{link.snippet}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {webLinks.length > 0 ? (
            <div>
              <p className="font-semibold text-[#3C4A42] mb-2">
                Web Menu Sources ({webLinks.length})
              </p>
              <ul className="space-y-1.5">
                {webLinks.slice(0, 8).map((link) => (
                  <li key={link.uri}>
                    <a
                      href={link.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#3C4A42] hover:text-[#14532D] hover:underline break-all"
                    >
                      <span className="line-clamp-1">{link.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

export function ResultViews({
  result,
  savedDishIds,
  savedDishCount,
  onToggleSaveDish,
  onInspectRestaurant,
  onOpenSavedDishes,
  onRefreshLiveMenu,
  onRefreshSearch,
  onScanMorePages,
  cacheSaveState = 'idle',
  savedRestaurantIds,
  onToggleSaveRestaurant,
  onOpenFeedback,
  isStreaming = false,
}: ResultViewsProps) {
  const [minStars, setMinStars] = useState<GoogleStarFilter>(0);
  const [minReviews, setMinReviews] = useState<GoogleReviewCountFilter>(0);
  const [sortBy, setSortBy] = useState<GoogleResultSort>('default');
  const [includeUnrated, setIncludeUnrated] = useState(false);

  const queryIdentity =
    result.mode === 'food'
      ? `food|${result.foodItem}|${result.city}`
      : result.mode === 'city'
        ? `city|${result.city}|${result.cuisine || ''}`
        : `restaurant|${result.restaurant.name}`;

  useEffect(() => {
    setMinStars(0);
    setMinReviews(0);
    setSortBy('default');
    setIncludeUnrated(false);
  }, [queryIdentity]);

  const resetGoogleFilters = () => {
    setMinStars(0);
    setMinReviews(0);
    setSortBy('default');
    setIncludeUnrated(false);
  };

  const foodFiltered = useMemo(() => {
    if (result.mode !== 'food') {
      return { visible: [], totalCount: 0, ratedCount: 0, unratedHiddenCount: 0 };
    }
    return filterAndSortWithGoogle(
      result.restaurants,
      minStars,
      minReviews,
      sortBy,
      includeUnrated,
    );
  }, [result, minStars, minReviews, sortBy, includeUnrated]);

  const cityFiltered = useMemo(() => {
    if (result.mode !== 'city') {
      return { visible: [], totalCount: 0, ratedCount: 0, unratedHiddenCount: 0 };
    }
    return filterAndSortWithGoogle(
      result.restaurants,
      minStars,
      minReviews,
      sortBy,
      includeUnrated,
    );
  }, [result, minStars, minReviews, sortBy, includeUnrated]);

  if (result.mode === 'food') {
    const filterActive = minStars > 0 || minReviews > 0;
    const savedWithoutRatings =
      result.cacheSource === 'firestore' && foodFiltered.ratedCount === 0;

    return (
      <div className="space-y-5">
        <KitchenSafetyReminderStrip />

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[#141B17]">
              Results for &ldquo;{result.foodItem}&rdquo; in {result.city}
            </h2>
            {result.summary ? (
              <p className="text-sm text-[#4A554E] mt-1 max-w-3xl">{result.summary}</p>
            ) : null}
          </div>
          {savedDishCount > 0 ? (
            <button
              type="button"
              onClick={onOpenSavedDishes}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Heart className="w-3.5 h-3.5 fill-[#14532D]" aria-hidden="true" />
              <span>Saved Dishes ({savedDishCount})</span>
            </button>
          ) : null}
        </div>

        {isStreaming ? (
          <StreamingStatusBanner label="Streaming matching restaurants as they finish checking..." />
        ) : (
          <SearchCacheStatusStrip
            cacheSource={result.cacheSource}
            cachedAtMs={result.cachedAtMs}
            cacheSaveState={cacheSaveState}
            onRefreshSearch={onRefreshSearch}
          />
        )}

        <GoogleResultsFilterBar
          minStars={minStars}
          onChangeMinStars={setMinStars}
          minReviews={minReviews}
          onChangeMinReviews={setMinReviews}
          sortBy={sortBy}
          onChangeSortBy={setSortBy}
          defaultSortLabel="Best Dish Match"
          totalCount={foodFiltered.totalCount}
          visibleCount={foodFiltered.visible.length}
          ratedCount={foodFiltered.ratedCount}
          unratedHiddenCount={foodFiltered.unratedHiddenCount}
          includeUnrated={includeUnrated}
          onToggleIncludeUnrated={() => setIncludeUnrated((prev) => !prev)}
          onResetFilters={resetGoogleFilters}
          cacheSource={result.cacheSource}
          onRefreshSearch={onRefreshSearch}
          isStreaming={isStreaming}
        />

        {result.restaurants.length === 0 && !isStreaming ? (
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-8 text-center">
            <p className="text-base font-semibold text-[#141B17]">
              No matching safe or modifiable versions found nearby.
            </p>
            <p className="text-sm text-[#55635B] mt-1">
              Try broadening your search city or switching to &ldquo;Explore by City&rdquo; to see safer local kitchens.
            </p>
          </div>
        ) : foodFiltered.visible.length === 0 && filterActive && !isStreaming ? (
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-8 text-center space-y-3">
            <p className="text-base font-semibold text-[#141B17]">
              {savedWithoutRatings
                ? 'Google ratings are not stored on saved lookups.'
                : 'No restaurants matched your Google star and review filters.'}
            </p>
            <p className="text-sm text-[#55635B] max-w-xl mx-auto">
              {savedWithoutRatings
                ? 'Run a live refresh to pull current Google star ratings and review counts, or reset filters to view all saved matches.'
                : 'Try lowering the minimum star or review threshold, include unrated spots, or reset filters.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {savedWithoutRatings && onRefreshSearch ? (
                <button
                  type="button"
                  onClick={onRefreshSearch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Refresh Live for Google Ratings</span>
                </button>
              ) : null}
              {!savedWithoutRatings && foodFiltered.unratedHiddenCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setIncludeUnrated(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
                >
                  Include unrated ({foodFiltered.unratedHiddenCount})
                </button>
              ) : null}
              <button
                type="button"
                onClick={resetGoogleFilters}
                className="inline-flex items-center px-4 py-2 text-xs font-semibold text-[#3C4A42] bg-white border border-[#DCE2DD] hover:bg-[#FAFBF9] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
              >
                Reset filters
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {foodFiltered.visible.map(({ item }) => {
              const dishSaveId = buildSavedDishId(
                item.restaurantName,
                item.dishName,
                result.city || item.address,
              );
              const dishSaved = savedDishIds.has(dishSaveId);
              const isSafe = item.safetyStatus === 'safe';
              return (
                <article
                  key={item.id}
                  className="bg-white border border-[#DCE2DD] rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-semibold text-[#141B17]">
                          {item.restaurantName}
                        </h3>
                        <p className="text-xs text-[#55635B] mt-0.5">
                          {item.cuisine} · {item.areaOrDistance}
                        </p>
                        {typeof item.googleRating === 'number' &&
                        Number.isFinite(item.googleRating) &&
                        item.googleRating >= 1 &&
                        item.googleRating <= 5 ? (
                          <div className="mt-1">
                            <GoogleReviewsInline
                              rating={item.googleRating}
                              reviewCount={item.googleReviewCount}
                            />
                          </div>
                        ) : null}
                      </div>

                      <div
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 px-2.5 py-1 rounded-md border ${
                          isSafe
                            ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                            : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                        }`}
                      >
                        {isSafe ? (
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{isSafe ? 'Safe As-Is' : 'Order with Tweaks'}</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-1.5 text-xs text-[#4A554E]">
                      <MapPin className="w-3.5 h-3.5 text-[#78857D] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{item.address}</span>
                      {toSafeHttpUrl(item.mapsUrl) ? (
                        <a
                          href={toSafeHttpUrl(item.mapsUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-1 text-[#14532D] font-medium hover:underline whitespace-nowrap shrink-0"
                        >
                          Maps
                        </a>
                      ) : null}
                    </div>

                    <div className="pt-3 border-t border-[#EDF0ED] space-y-2">
                      <p className="text-sm font-semibold text-[#141B17]">
                        {item.dishName}
                      </p>
                      {item.dishDescription ? (
                        <p className="text-xs text-[#4A554E] leading-relaxed">
                          {item.dishDescription}
                        </p>
                      ) : null}
                      <p className="text-xs text-[#3C4A42]">
                        {item.verdictSummary}
                      </p>

                      {item.requiredModifications ? (
                        <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#78350F]">
                          <span className="font-semibold">Required kitchen tweaks: </span>
                          <strong className="font-bold">{item.requiredModifications}</strong>
                        </div>
                      ) : null}

                      <p className="text-xs text-[#55635B]">
                        <span className="font-medium text-[#3C4A42]">Cross-contact check: </span>
                        {item.crossContactNote}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#EDF0ED] flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectRestaurant(
                          item.restaurantName,
                          result.city,
                          item.address,
                          item.mapsUrl,
                        )
                      }
                      className="text-xs font-medium text-[#3C4A42] hover:text-[#14532D] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      View full menu details
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onToggleSaveDish({
                          id: dishSaveId,
                          restaurantName: item.restaurantName,
                          restaurantAddress: item.address || result.city,
                          city: result.city,
                          dishName: item.dishName,
                          safetyStatus: item.safetyStatus,
                          modificationNote: item.requiredModifications || '',
                        })
                      }
                      aria-pressed={dishSaved}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        dishSaved
                          ? 'bg-[#14532D] text-white'
                          : 'bg-[#FAFBF9] border border-[#D4DCD5] text-[#141B17] hover:border-[#14532D] hover:text-[#14532D]'
                      }`}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${dishSaved ? 'fill-white' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{dishSaved ? 'Dish Saved' : 'Save Dish'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {!isStreaming ? (
          <>
            <ResultsFeedbackStrip onOpenFeedback={onOpenFeedback} />

            <GroundingSourcesBar links={result.groundingLinks} />
          </>
        ) : null}
      </div>
    );
  }

  if (result.mode === 'restaurant') {
    return (
      <div className="space-y-5">
        <KitchenSafetyReminderStrip />

        {/* Restaurant Header Summary */}
        <section className="bg-white border border-[#DCE2DD] rounded-xl p-5 sm:p-6">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#55635B]">
                <span>{result.restaurant.cuisine}</span>
                <span aria-hidden="true">·</span>
                <span>{result.restaurant.address}</span>
                {toSafeHttpUrl(result.restaurant.mapsUrl) ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={toSafeHttpUrl(result.restaurant.mapsUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#14532D] font-semibold hover:underline"
                    >
                      Open in Google Maps
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </>
                ) : null}
              </div>
              <h2 className="font-serif text-2xl font-semibold text-[#141B17]">
                {result.restaurant.name}
              </h2>
              <p className="text-sm text-[#4A554E] max-w-3xl">
                {result.restaurant.overview}
              </p>
              {(() => {
                const overview = (result.restaurant.overview || '').toLowerCase();
                const offersInOverview =
                  /\b(offers?|supports?|provides?|dedicated|selectable|custom|available)\b[\s\S]{0,60}\b(jain|swaminarayan)\b|\b(jain|swaminarayan)\b[\s\S]{0,60}\b(prep|preparation|option|options|modal|selector|available|on request|upon request)\b/i.test(
                    overview,
                  ) &&
                  !/\b(no|not|without|unable to|does not offer|doesn't offer)\b[\s\S]{0,25}\b(jain|swaminarayan)\b/i.test(
                    overview,
                  );
                const offersInTweaks = result.orderWithTweaks.some((dish) =>
                  /\b(select|choose)\s+['"]?(jain|swaminarayan)['"]?|\bpreparation\s+(option|options|modal|selector)\b/i.test(
                    dish.modificationRequired || '',
                  ),
                );
                if (!offersInOverview && !offersInTweaks) return null;
                return (
                  <div className="mt-2 px-3 py-2 rounded-lg bg-[#F3F8F4] border border-[#CFE2D3] text-xs text-[#14532D] max-w-3xl flex items-start gap-2">
                    <SlidersHorizontal
                      className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#14532D]"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-semibold">
                        Custom Jain / Swaminarayan Prep Available:
                      </strong>{' '}
                      Online ordering menus may hide these options until you click a dish—look for{' '}
                      <strong className="font-semibold">Preparation</strong> inside the dish modal or ask your server.
                    </span>
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center gap-4 text-xs tabular-nums shrink-0 pt-1">
              <div className="text-left sm:text-right">
                <p className="font-semibold text-[#15803D]">{result.readyToOrder.length} Ready</p>
                <p className="text-[#55635B]">Order as-is</p>
              </div>
              <div className="h-7 w-px bg-[#E4E7E4]" aria-hidden="true" />
              <div className="text-left sm:text-right">
                <p className="font-semibold text-[#B45309]">{result.orderWithTweaks.length} With Tweaks</p>
                <p className="text-[#55635B]">Modifiable</p>
              </div>
              <div className="h-7 w-px bg-[#E4E7E4]" aria-hidden="true" />
              <div className="text-left sm:text-right">
                <p className="font-semibold text-[#B91C1C]">{result.doNotOrder.length} Avoid</p>
                <p className="text-[#55635B]">Blocked</p>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3.5 border-t border-[#EDF0ED] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            {isStreaming ? (
              <div className="flex items-center gap-2 text-[#14532D] font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                <span>Auditing remaining menu dishes live...</span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#4A554E]">
                {result.cacheSource === 'camera' || result.menuSource === 'camera' ? (
                  <>
                    <Camera className="w-3.5 h-3.5 text-[#14532D] shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-semibold text-[#14532D]">Scanned menu</strong>
                      {result.cacheSource === 'firestore' && result.cachedAtMs
                        ? ` (updated ${new Date(result.cachedAtMs).toLocaleDateString()})`
                        : ''}
                      {' · Switch diets or allergens above to filter instantly'}
                    </span>
                  </>
                ) : (
                  <span>
                    {result.cacheSource === 'firestore' && result.cachedAtMs
                      ? `Updated ${new Date(result.cachedAtMs).toLocaleDateString()} · `
                      : ''}
                    Switch diets or allergens above to filter instantly
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(() => {
                const saveId = buildSavedRestaurantId(
                  result.restaurant.name,
                  result.restaurant.address,
                  result.taggedMenu?.placeId,
                );
                const isSaved = savedRestaurantIds.has(saveId);
                return (
                  <button
                    type="button"
                    onClick={() =>
                      onToggleSaveRestaurant({
                        id: saveId,
                        restaurantName: result.restaurant.name,
                        address: result.restaurant.address,
                        cuisine: result.restaurant.cuisine || 'Restaurant',
                        city: result.restaurant.address,
                        placeId: result.taggedMenu?.placeId,
                        mapsUrl: result.restaurant.mapsUrl,
                      })
                    }
                    aria-pressed={isSaved}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isSaved
                        ? 'bg-[#14532D] border-[#14532D] text-white hover:bg-[#114224]'
                        : 'bg-white border-[#B8D4BE] text-[#14532D] hover:bg-[#F3F8F4]'
                    }`}
                  >
                    <Bookmark
                      className={`w-3.5 h-3.5 ${isSaved ? 'fill-white' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isSaved ? 'Saved Restaurant' : 'Save Restaurant'}</span>
                  </button>
                );
              })()}

              {onScanMorePages ? (
                <button
                  type="button"
                  onClick={onScanMorePages}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {result.cacheSource === 'camera' || result.menuSource === 'camera'
                      ? 'Scan More Pages'
                      : 'Scan Menu'}
                  </span>
                </button>
              ) : null}

              {onRefreshLiveMenu && result.cacheSource !== 'camera' ? (
                <button
                  type="button"
                  onClick={onRefreshLiveMenu}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3C4A42] bg-[#FAFBF9] border border-[#D4DCD5] hover:border-[#14532D] hover:text-[#14532D] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Refresh Live Menu</span>
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* Three Color-Coded Menu Sections */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Column 1: Ready to Order */}
          <section className="bg-white border border-[#BBF7D0] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#F0FDF4] border-b border-[#BBF7D0] flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#15803D] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                Ready to Order
              </h3>
              <span className="text-xs font-semibold text-[#15803D] tabular-nums">
                {result.readyToOrder.length}
              </span>
            </div>
            <div className="divide-y divide-[#EDF0ED]">
              {result.readyToOrder.length === 0 ? (
                <p className="p-5 text-xs text-[#55635B]">
                  No dishes are safely compliant as-is under your strict rules. Check &ldquo;Order with Tweaks&rdquo; next.
                </p>
              ) : (
                result.readyToOrder.map((dish) => {
                  const dishSaveId = buildSavedDishId(
                    result.restaurant.name,
                    dish.dishName,
                    result.restaurant.address,
                  );
                  const dishSaved = savedDishIds.has(dishSaveId);
                  return (
                    <div key={dish.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#141B17]">
                            {dish.dishName}
                          </p>
                          <p className="text-xs text-[#55635B]">{dish.category}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onToggleSaveDish({
                              id: dishSaveId,
                              restaurantName: result.restaurant.name,
                              restaurantAddress: result.restaurant.address,
                              city: result.restaurant.address,
                              dishName: dish.dishName,
                              safetyStatus: 'safe',
                              modificationNote: '',
                              placeId: result.taggedMenu?.placeId,
                            })
                          }
                          aria-pressed={dishSaved}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            dishSaved
                              ? 'bg-[#14532D] text-white'
                              : 'bg-[#F3F8F4] text-[#14532D] hover:bg-[#E4F0E6]'
                          }`}
                        >
                          <Heart
                            className={`w-3 h-3 ${dishSaved ? 'fill-white' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{dishSaved ? 'Saved' : 'Save Dish'}</span>
                        </button>
                      </div>
                      {dish.description ? (
                        <p className="text-xs text-[#4A554E]">{dish.description}</p>
                      ) : null}
                      <p className="text-xs text-[#15803D]">{dish.explanation}</p>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Column 2: Order with Tweaks */}
          <section className="bg-white border border-[#FDE68A] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FFFBEB] border-b border-[#FDE68A] flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#B45309] flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
                Order with Tweaks
              </h3>
              <span className="text-xs font-semibold text-[#B45309] tabular-nums">
                {result.orderWithTweaks.length}
              </span>
            </div>
            <div className="divide-y divide-[#EDF0ED]">
              {result.orderWithTweaks.length === 0 ? (
                <p className="p-5 text-xs text-[#55635B]">
                  No modifiable dishes identified for this menu.
                </p>
              ) : (
                result.orderWithTweaks.map((dish) => {
                  const dishSaveId = buildSavedDishId(
                    result.restaurant.name,
                    dish.dishName,
                    result.restaurant.address,
                  );
                  const dishSaved = savedDishIds.has(dishSaveId);
                  return (
                    <div key={dish.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#141B17]">
                            {dish.dishName}
                          </p>
                          <p className="text-xs text-[#55635B]">{dish.category}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onToggleSaveDish({
                              id: dishSaveId,
                              restaurantName: result.restaurant.name,
                              restaurantAddress: result.restaurant.address,
                              city: result.restaurant.address,
                              dishName: dish.dishName,
                              safetyStatus: 'modifiable',
                              modificationNote: dish.modificationRequired || '',
                              placeId: result.taggedMenu?.placeId,
                            })
                          }
                          aria-pressed={dishSaved}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            dishSaved
                              ? 'bg-[#14532D] text-white'
                              : 'bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] hover:bg-[#FEF3C7]'
                          }`}
                        >
                          <Heart
                            className={`w-3 h-3 ${dishSaved ? 'fill-white' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{dishSaved ? 'Saved' : 'Save Dish'}</span>
                        </button>
                      </div>
                      {dish.description ? (
                        <p className="text-xs text-[#4A554E]">{dish.description}</p>
                      ) : null}
                      {dish.modificationRequired ? (
                        <p className="text-xs text-[#78350F] bg-[#FFFBEB] p-2.5 rounded-md border border-[#FDE68A]">
                          Required tweak: <strong className="font-bold">{dish.modificationRequired}</strong>
                        </p>
                      ) : null}
                      <p className="text-xs text-[#55635B]">{dish.explanation}</p>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Column 3: Do Not Order */}
          <section className="bg-white border border-[#FECACA] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FEF2F2] border-b border-[#FECACA] flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#B91C1C] flex items-center gap-2">
                <Ban className="w-4 h-4 shrink-0" aria-hidden="true" />
                Do Not Order
              </h3>
              <span className="text-xs font-semibold text-[#B91C1C] tabular-nums">
                {result.doNotOrder.length}
              </span>
            </div>
            <div className="divide-y divide-[#EDF0ED]">
              {result.doNotOrder.length === 0 ? (
                <p className="p-5 text-xs text-[#55635B]">
                  No blocked items flagged in the audited selection.
                </p>
              ) : (
                result.doNotOrder.map((dish) => (
                  <div key={dish.id} className="p-4 space-y-1.5">
                    <div>
                      <p className="text-sm font-semibold text-[#141B17]">
                        {dish.dishName}
                      </p>
                      <p className="text-xs text-[#55635B]">{dish.category}</p>
                    </div>
                    {dish.blockingIngredients && dish.blockingIngredients.length > 0 ? (
                      <p className="text-xs font-medium text-[#B91C1C]">
                        Blocked: {dish.blockingIngredients.join(' · ')}
                      </p>
                    ) : null}
                    <p className="text-xs text-[#4A554E]">{dish.explanation}</p>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        {!isStreaming ? (
          <>
            <ResultsFeedbackStrip onOpenFeedback={onOpenFeedback} />

            <GroundingSourcesBar links={result.groundingLinks} />
          </>
        ) : null}
      </div>
    );
  }

  // Mode 3: Explore by City (Compact grid with Ready / Tweaks / Avoid counts)
  const cityFilterActive = minStars > 0 || minReviews > 0;
  const citySavedWithoutRatings =
    result.cacheSource === 'firestore' && cityFiltered.ratedCount === 0;

  return (
    <div className="space-y-5">
      <KitchenSafetyReminderStrip />

      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[#141B17]">
            {result.cuisine
              ? `Safe ${result.cuisine} Dining Ranking in ${result.city}`
              : `Safe Dining Ranking in ${result.city}`}
            <span className="ml-2 text-sm font-sans font-medium text-[#55635B] tabular-nums">
              ({result.restaurants.length} places)
            </span>
          </h2>
          {result.summary ? (
            <p className="text-sm text-[#4A554E] mt-1 max-w-3xl">{result.summary}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-[#3C4A42] shrink-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D]">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            8+ Safe
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309]">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            2–7 Safe
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]">
            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
            0–1 Safe
          </span>
        </div>
      </div>

      {isStreaming ? (
        <StreamingStatusBanner label="Streaming local restaurants and final ranking order..." />
      ) : (
        <SearchCacheStatusStrip
          cacheSource={result.cacheSource}
          cachedAtMs={result.cachedAtMs}
          cacheSaveState={cacheSaveState}
          onRefreshSearch={onRefreshSearch}
        />
      )}

      <GoogleResultsFilterBar
        minStars={minStars}
        onChangeMinStars={setMinStars}
        minReviews={minReviews}
        onChangeMinReviews={setMinReviews}
        sortBy={sortBy}
        onChangeSortBy={setSortBy}
        defaultSortLabel="Most Safe Dishes"
        totalCount={cityFiltered.totalCount}
        visibleCount={cityFiltered.visible.length}
        ratedCount={cityFiltered.ratedCount}
        unratedHiddenCount={cityFiltered.unratedHiddenCount}
        includeUnrated={includeUnrated}
        onToggleIncludeUnrated={() => setIncludeUnrated((prev) => !prev)}
        onResetFilters={resetGoogleFilters}
        cacheSource={result.cacheSource}
        onRefreshSearch={onRefreshSearch}
        isStreaming={isStreaming}
      />

      {cityFiltered.visible.length === 0 && cityFilterActive && !isStreaming ? (
        <div className="bg-white border border-[#DCE2DD] rounded-xl p-8 text-center space-y-3">
          <p className="text-base font-semibold text-[#141B17]">
            {citySavedWithoutRatings
              ? 'Google ratings are not stored on saved lookups.'
              : 'No restaurants matched your Google star and review filters.'}
          </p>
          <p className="text-sm text-[#55635B] max-w-xl mx-auto">
            {citySavedWithoutRatings
              ? 'Run a live refresh to pull current Google star ratings and review counts, or reset filters to view all saved city rankings.'
              : 'Try lowering the minimum star or review threshold, include unrated spots, or reset filters.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {citySavedWithoutRatings && onRefreshSearch ? (
              <button
                type="button"
                onClick={onRefreshSearch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Refresh Live for Google Ratings</span>
              </button>
            ) : null}
            {!citySavedWithoutRatings && cityFiltered.unratedHiddenCount > 0 ? (
              <button
                type="button"
                onClick={() => setIncludeUnrated(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
              >
                Include unrated ({cityFiltered.unratedHiddenCount})
              </button>
            ) : null}
            <button
              type="button"
              onClick={resetGoogleFilters}
              className="inline-flex items-center px-4 py-2 text-xs font-semibold text-[#3C4A42] bg-white border border-[#DCE2DD] hover:bg-[#FAFBF9] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
            >
              Reset filters
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cityFiltered.visible.map(({ item: rest, originalIndex }) => {
            const readyCount =
              typeof rest.readyCount === 'number'
                ? rest.readyCount
                : Math.max(0, rest.safeMainDishCount - rest.modifiableMainDishCount);
            const tweaksCount =
              typeof rest.tweaksCount === 'number'
                ? rest.tweaksCount
                : rest.modifiableMainDishCount;
            const avoidCount = typeof rest.avoidCount === 'number' ? rest.avoidCount : 0;

            const tierDotClass =
              rest.badgeTier === 'green'
                ? 'bg-[#15803D]'
                : rest.badgeTier === 'yellow'
                  ? 'bg-[#D97706]'
                  : 'bg-[#DC2626]';

            return (
              <article
                key={rest.id}
                className="bg-white border border-[#DCE2DD] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3.5"
              >
                <div className="space-y-1.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono tabular-nums text-[#55635B]">
                        #{originalIndex + 1}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${tierDotClass}`}
                        aria-hidden="true"
                      />
                      <h3 className="text-base font-semibold text-[#141B17] leading-snug">
                        {rest.restaurantName}
                      </h3>
                    </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#55635B]">
                    <span>{rest.cuisine}</span>
                    {typeof rest.googleRating === 'number' &&
                    Number.isFinite(rest.googleRating) &&
                    rest.googleRating >= 1 &&
                    rest.googleRating <= 5 ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <GoogleReviewsInline
                          rating={rest.googleRating}
                          reviewCount={rest.googleReviewCount}
                        />
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4A554E]">
                  <span>{rest.address}</span>
                  {toSafeHttpUrl(rest.mapsUrl) ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <a
                        href={toSafeHttpUrl(rest.mapsUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#14532D] font-medium hover:underline whitespace-nowrap"
                      >
                        Google Maps
                      </a>
                    </>
                  ) : null}
                </div>

                {rest.notes ? (
                  <p className="text-xs text-[#3C4A42] leading-relaxed">{rest.notes}</p>
                ) : null}
              </div>

              <div className="space-y-3">
                <div className="pt-3 border-t border-[#EDF0ED] grid grid-cols-3 gap-2 text-center tabular-nums">
                  <div className="rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] py-2 px-2">
                    <p className="text-sm font-bold text-[#15803D]">{readyCount}</p>
                    <p className="text-[11px] font-medium text-[#166534]">Ready</p>
                  </div>
                  <div className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] py-2 px-2">
                    <p className="text-sm font-bold text-[#B45309]">{tweaksCount}</p>
                    <p className="text-[11px] font-medium text-[#92400E]">Tweaks</p>
                  </div>
                  <div className="rounded-lg bg-[#FEF2F2] border border-[#FECACA] py-2 px-2">
                    <p className="text-sm font-bold text-[#B91C1C]">{avoidCount}</p>
                    <p className="text-[11px] font-medium text-[#991B1B]">Avoid</p>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-[#EDF0ED] flex flex-wrap items-center justify-between gap-2">
                  {(() => {
                    const saveId = buildSavedRestaurantId(
                      rest.restaurantName,
                      result.city || rest.address,
                    );
                    const isSaved = savedRestaurantIds.has(saveId);
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleSaveRestaurant({
                            id: saveId,
                            restaurantName: rest.restaurantName,
                            address: rest.address || result.city,
                            cuisine: rest.cuisine || 'Restaurant',
                            city: result.city,
                            mapsUrl: rest.mapsUrl,
                          })
                        }
                        aria-pressed={isSaved}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isSaved
                            ? 'bg-[#14532D] border-[#14532D] text-white hover:bg-[#114224]'
                            : 'bg-white border-[#D4DCD5] text-[#4A554E] hover:border-[#14532D] hover:text-[#14532D]'
                        }`}
                      >
                        <Bookmark
                          className={`w-3.5 h-3.5 ${isSaved ? 'fill-white' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{isSaved ? 'Saved Restaurant' : 'Save Restaurant'}</span>
                      </button>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() =>
                      onInspectRestaurant(
                        rest.restaurantName,
                        result.city,
                        rest.address,
                        rest.mapsUrl,
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <span>View Menu Details</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
        </div>
      )}

      {!isStreaming ? (
        <>
          <ResultsFeedbackStrip onOpenFeedback={onOpenFeedback} />

          <GroundingSourcesBar links={result.groundingLinks} />
        </>
      ) : null}
    </div>
  );
}
