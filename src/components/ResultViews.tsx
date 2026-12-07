import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Database,
  ExternalLink,
  MapPin,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  CityExploreResponse,
  FoodSearchResponse,
  GroundingLink,
  RestaurantSearchResponse,
  SelectedDish,
} from '../types';

type SearchResult =
  | FoodSearchResponse
  | RestaurantSearchResponse
  | CityExploreResponse;

interface ResultViewsProps {
  result: SearchResult;
  selectedDishes: SelectedDish[];
  onToggleDish: (dish: SelectedDish) => void;
  onInspectRestaurant: (restaurantName: string, city: string) => void;
  onOpenOrderModal: () => void;
  onRefreshLiveMenu?: () => void;
  cacheSaveState?: 'idle' | 'saved';
}

function GroundingSourcesBar({ links }: { links: GroundingLink[] }) {
  if (!links.length) return null;

  const mapsLinks = links.filter((l) => l.source === 'maps');
  const webLinks = links.filter((l) => l.source === 'web');

  return (
    <aside
      aria-label="Grounded Google Maps and Google Search sources"
      className="bg-white border border-[#DCE2DD] rounded-xl p-5"
    >
      <h3 className="text-sm font-semibold text-[#141B17] mb-3">
        Verified Grounding Sources
      </h3>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        {mapsLinks.length > 0 ? (
          <div>
            <p className="font-semibold text-[#3C4A42] mb-2">
              Google Maps Places ({mapsLinks.length})
            </p>
            <ul className="space-y-2">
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
              Google Search Menu &amp; Web Sources ({webLinks.length})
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
    </aside>
  );
}

export function ResultViews({
  result,
  selectedDishes,
  onToggleDish,
  onInspectRestaurant,
  onOpenOrderModal,
  onRefreshLiveMenu,
  cacheSaveState = 'idle',
}: ResultViewsProps) {
  const isDishSelected = (id: string) => selectedDishes.some((d) => d.id === id);

  if (result.mode === 'food') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="font-serif text-xl sm:text-2xl font-semibold text-[#141B17]">
              Results for &ldquo;{result.foodItem}&rdquo; in {result.city}
            </h2>
            <p className="text-sm text-[#4A554E] mt-1 max-w-3xl">{result.summary}</p>
          </div>
          <button
            type="button"
            onClick={onOpenOrderModal}
            className="self-start sm:self-auto px-4 py-2 text-xs sm:text-sm font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            Review Kitchen Card ({selectedDishes.length})
          </button>
        </div>

        {result.restaurants.length === 0 ? (
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-8 text-center">
            <p className="text-base font-semibold text-[#141B17]">
              No matching safe or modifiable versions found nearby.
            </p>
            <p className="text-sm text-[#55635B] mt-1">
              Try broadening your search city or switching to &ldquo;Explore by City&rdquo; to see safer local kitchens.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {result.restaurants.map((item) => {
              const selected = isDishSelected(item.id);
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
                      {item.mapsUrl ? (
                        <a
                          href={item.mapsUrl}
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
                        onInspectRestaurant(item.restaurantName, result.city)
                      }
                      className="text-xs font-medium text-[#3C4A42] hover:text-[#14532D] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      View full menu details
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onToggleDish({
                          id: item.id,
                          restaurantName: item.restaurantName,
                          restaurantAddress: item.address,
                          dishName: item.dishName,
                          safetyStatus: item.safetyStatus,
                          modificationNote: item.requiredModifications,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selected
                          ? 'bg-[#14532D] text-white'
                          : 'bg-[#FAFBF9] border border-[#D4DCD5] text-[#141B17] hover:border-[#14532D] hover:text-[#14532D]'
                      }`}
                    >
                      {selected ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Selected for Order</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Select Dish</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <GroundingSourcesBar links={result.groundingLinks} />
      </div>
    );
  }

  if (result.mode === 'restaurant') {
    return (
      <div className="space-y-6">
        {/* Restaurant Header Summary */}
        <section className="bg-white border border-[#DCE2DD] rounded-xl p-5 sm:p-6">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#55635B]">
                <span>{result.restaurant.cuisine}</span>
                <span aria-hidden="true">·</span>
                <span>{result.restaurant.address}</span>
                {result.restaurant.mapsUrl ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={result.restaurant.mapsUrl}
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
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#4A554E]">
              <Database className="w-3.5 h-3.5 text-[#14532D] shrink-0" aria-hidden="true" />
              {result.cacheSource === 'firestore' ? (
                <span>
                  <strong className="font-semibold text-[#14532D]">Loaded from shared menu cache</strong>
                  {result.cachedAtMs
                    ? ` (updated ${new Date(result.cachedAtMs).toLocaleDateString()})`
                    : ''}
                  {' · Switch diets or allergens above for instant re-filtering'}
                </span>
              ) : (
                <span>
                  <strong className="font-semibold text-[#141B17]">Fresh menu details</strong>
                  {cacheSaveState === 'saved'
                    ? ' · Saved to shared cache for 20 days'
                    : ' · Switch diets or allergens above for instant re-filtering'}
                </span>
              )}
            </div>

            {onRefreshLiveMenu ? (
              <button
                type="button"
                onClick={onRefreshLiveMenu}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3C4A42] bg-[#FAFBF9] border border-[#D4DCD5] hover:border-[#14532D] hover:text-[#14532D] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Refresh Live Menu</span>
              </button>
            ) : null}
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
                  const selected = isDishSelected(dish.id);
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
                            onToggleDish({
                              id: dish.id,
                              restaurantName: result.restaurant.name,
                              restaurantAddress: result.restaurant.address,
                              dishName: dish.dishName,
                              safetyStatus: 'safe',
                              modificationNote: '',
                            })
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            selected
                              ? 'bg-[#14532D] text-white'
                              : 'bg-[#F3F8F4] text-[#14532D] hover:bg-[#E4F0E6]'
                          }`}
                        >
                          {selected ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
                              Selected
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3" aria-hidden="true" />
                              Select
                            </>
                          )}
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
                  const selected = isDishSelected(dish.id);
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
                            onToggleDish({
                              id: dish.id,
                              restaurantName: result.restaurant.name,
                              restaurantAddress: result.restaurant.address,
                              dishName: dish.dishName,
                              safetyStatus: 'modifiable',
                              modificationNote: dish.modificationRequired || '',
                            })
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            selected
                              ? 'bg-[#14532D] text-white'
                              : 'bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] hover:bg-[#FEF3C7]'
                          }`}
                        >
                          {selected ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
                              Selected
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3" aria-hidden="true" />
                              Select
                            </>
                          )}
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

        <GroundingSourcesBar links={result.groundingLinks} />
      </div>
    );
  }

  // Mode 3: Explore by City (Compact grid with Ready / Tweaks / Avoid counts)
  return (
    <div className="space-y-6">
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
          <p className="text-sm text-[#4A554E] mt-1 max-w-3xl">{result.summary}</p>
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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {result.restaurants.map((rest, idx) => {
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
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono tabular-nums text-[#55635B]">
                        #{idx + 1}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${tierDotClass}`}
                        aria-hidden="true"
                      />
                      <h3 className="text-base font-semibold text-[#141B17] leading-snug">
                        {rest.restaurantName}
                      </h3>
                    </div>
                    <p className="text-xs text-[#55635B] mt-0.5">{rest.cuisine}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onInspectRestaurant(rest.restaurantName, result.city)
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <span>View Menu Details</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4A554E]">
                  <span>{rest.address}</span>
                  {rest.mapsUrl ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <a
                        href={rest.mapsUrl}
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
            </article>
          );
        })}
      </div>

      <GroundingSourcesBar links={result.groundingLinks} />
    </div>
  );
}
