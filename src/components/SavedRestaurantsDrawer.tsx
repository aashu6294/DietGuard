import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Cloud,
  ExternalLink,
  HardDrive,
  Heart,
  LogIn,
  LogOut,
  MapPin,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { toSafeHttpUrl } from '../lib/safeUrl';
import type { SavedDish, SavedRestaurant } from '../types';

interface SavedRestaurantsDrawerProps {
  isOpen: boolean;
  initialTab?: 'restaurants' | 'dishes';
  onClose: () => void;
  savedRestaurants: SavedRestaurant[];
  savedDishes: SavedDish[];
  onInspectSaved: (saved: SavedRestaurant) => void;
  onInspectSavedDish: (dish: SavedDish) => void;
  onRemoveSaved: (id: string) => void;
  onRemoveSavedDish: (id: string) => void;
  googleUserEmail: string | null;
  googleUserName: string | null;
  isAuthBusy: boolean;
  isSyncing: boolean;
  authError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function SavedRestaurantsDrawer({
  isOpen,
  initialTab = 'restaurants',
  onClose,
  savedRestaurants,
  savedDishes,
  onInspectSaved,
  onInspectSavedDish,
  onRemoveSaved,
  onRemoveSavedDish,
  googleUserEmail,
  googleUserName,
  isAuthBusy,
  isSyncing,
  authError,
  onSignIn,
  onSignOut,
}: SavedRestaurantsDrawerProps) {
  const [activeTab, setActiveTab] = useState<'restaurants' | 'dishes'>(initialTab);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, initialTab, onClose]);

  const groupedDishes = useMemo(() => {
    const map = new Map<
      string,
      { restaurantName: string; restaurantAddress: string; city: string; dishes: SavedDish[] }
    >();
    for (const dish of savedDishes) {
      const key = `${dish.restaurantName.toLowerCase()}::${dish.city.toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        existing.dishes.push(dish);
      } else {
        map.set(key, {
          restaurantName: dish.restaurantName,
          restaurantAddress: dish.restaurantAddress,
          city: dish.city,
          dishes: [dish],
        });
      }
    }
    return Array.from(map.values());
  }, [savedDishes]);

  if (!isOpen) return null;

  const totalCount = savedRestaurants.length + savedDishes.length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#141B17]/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="saved-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-lg h-full flex flex-col border-l border-[#DCE2DD] shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E4E7E4] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#F3F8F4] border border-[#B8D4BE] flex items-center justify-center shrink-0">
              <Bookmark className="w-4 h-4 text-[#14532D]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="saved-drawer-title"
                className="font-serif text-lg font-semibold text-[#141B17] truncate"
              >
                Your Saved Spots &amp; Dishes
                {totalCount > 0 ? (
                  <span className="ml-1.5 font-sans text-sm font-medium text-[#55635B] tabular-nums">
                    ({totalCount})
                  </span>
                ) : null}
              </h2>
              <p className="text-xs text-[#55635B]">
                Your bookmarked restaurants and go-to safe dishes
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close saved drawer"
            className="p-2 text-[#55635B] hover:text-[#141B17] hover:bg-[#F3F5F3] rounded-lg cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Sync Status Strip */}
        <div className="px-5 py-3 bg-[#F9FAF8] border-b border-[#E4E7E4] space-y-2">
          {googleUserEmail ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <Cloud className="w-4 h-4 text-[#14532D] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#14532D]">
                    {isSyncing ? 'Syncing across devices…' : 'Synced across your devices'}
                  </p>
                  <p className="text-xs text-[#4A554E] truncate">
                    {googleUserName ? `${googleUserName} · ` : ''}
                    {googleUserEmail}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                disabled={isAuthBusy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#4A554E] bg-white border border-[#D4DCD5] hover:border-[#141B17] hover:text-[#141B17] rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <HardDrive className="w-4 h-4 text-[#4A554E] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#141B17]">
                    Saved on this browser (no account required)
                  </p>
                  <p className="text-xs text-[#55635B]">
                    Sign in with Google to back up and sync across phone &amp; desktop.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                disabled={isAuthBusy}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isAuthBusy ? 'Signing in…' : 'Sign in with Google'}</span>
              </button>
            </div>
          )}

          {authError ? (
            <p role="alert" className="text-xs text-[#B91C1C]">
              {authError}
            </p>
          ) : null}
        </div>

        {/* Two Tabs: Restaurants vs Dishes */}
        <div className="px-5 pt-2.5 border-b border-[#E4E7E4] flex items-center gap-6 text-xs sm:text-sm font-medium">
          <button
            type="button"
            onClick={() => setActiveTab('restaurants')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'restaurants'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Restaurants ({savedRestaurants.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dishes')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'dishes'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <Heart className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Saved Dishes ({savedDishes.length})</span>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'restaurants' ? (
            savedRestaurants.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
                <div className="w-11 h-11 rounded-xl bg-[#F3F8F4] border border-[#DCE8DF] flex items-center justify-center mb-3">
                  <Bookmark className="w-5 h-5 text-[#14532D]" aria-hidden="true" />
                </div>
                <p className="text-sm font-semibold text-[#141B17]">
                  No saved restaurants yet
                </p>
                <p className="text-xs text-[#55635B] mt-1 max-w-xs leading-relaxed">
                  Tap <strong className="font-semibold text-[#3C4A42]">Save</strong> on any restaurant in Find Dish, Menu Details, or Explore by City to keep your go-to safe spots here.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {savedRestaurants.map((saved) => (
                  <li
                    key={saved.id}
                    className="bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#141B17] leading-snug">
                          {saved.restaurantName}
                        </h3>
                        <p className="text-xs text-[#55635B] mt-0.5">
                          {saved.cuisine}
                          {saved.city ? ` · ${saved.city}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveSaved(saved.id)}
                        aria-label={`Remove ${saved.restaurantName} from saved`}
                        className="p-1.5 text-[#78857D] hover:text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md cursor-pointer transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {saved.address ? (
                      <div className="flex items-start gap-1.5 text-xs text-[#4A554E]">
                        <MapPin className="w-3.5 h-3.5 text-[#78857D] shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="leading-snug">{saved.address}</span>
                      </div>
                    ) : null}

                    <div className="pt-2 border-t border-[#E8ECE8] flex items-center justify-between gap-2">
                      {toSafeHttpUrl(saved.mapsUrl) ? (
                        <a
                          href={toSafeHttpUrl(saved.mapsUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#4A554E] hover:text-[#14532D] hover:underline"
                        >
                          <span>Google Maps</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-[11px] text-[#78857D]">
                          Saved {new Date(saved.savedAtMs).toLocaleDateString()}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => onInspectSaved(saved)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <span>View Menu Details</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <>
              {/* Always-visible slim safety reminder inside Saved Dishes */}
              <div className="px-3.5 py-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-2 text-xs text-[#78350F]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Always verify shared fryers, utensils, and recipe changes directly with your server before ordering.
                </span>
              </div>

              {savedDishes.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-12 px-4">
                  <div className="w-11 h-11 rounded-xl bg-[#F3F8F4] border border-[#DCE8DF] flex items-center justify-center mb-3">
                    <Heart className="w-5 h-5 text-[#14532D]" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-semibold text-[#141B17]">
                    No saved dishes yet
                  </p>
                  <p className="text-xs text-[#55635B] mt-1 max-w-xs leading-relaxed">
                    Tap <strong className="font-semibold text-[#3C4A42]">Save Dish</strong> on any Ready or Modifiable dish to remember exactly what to order and what tweaks to ask for.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {groupedDishes.map((group) => (
                    <div
                      key={`${group.restaurantName}-${group.city}`}
                      className="rounded-xl border border-[#DCE2DD] bg-[#FAFBF9] overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-[#F1F4F1] border-b border-[#E0E6E1] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-xs font-semibold text-[#141B17] truncate">
                            {group.restaurantName}
                          </h3>
                          <p className="text-[11px] text-[#55635B] truncate">
                            {group.restaurantAddress || group.city}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectSavedDish(group.dishes[0])}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#14532D] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>Full Menu</span>
                          <ArrowRight className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>

                      <ul className="divide-y divide-[#E8ECE8] bg-white">
                        {group.dishes.map((dish) => (
                          <li
                            key={dish.id}
                            className="px-4 py-3 flex items-start justify-between gap-3"
                          >
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-sm font-semibold text-[#141B17]">
                                  {dish.dishName}
                                </p>
                                {dish.safetyStatus === 'safe' ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] px-1.5 py-0.5 rounded">
                                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                    Safe As-Is
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 rounded">
                                    <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                                    With Tweaks
                                  </span>
                                )}
                              </div>

                              {dish.modificationNote ? (
                                <p className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5 rounded-md">
                                  Ask server: <strong className="font-bold">{dish.modificationNote}</strong>
                                </p>
                              ) : (
                                <p className="text-xs text-[#55635B]">
                                  Confirm no hidden restricted ingredients with server.
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => onRemoveSavedDish(dish.id)}
                              aria-label={`Remove ${dish.dishName} from saved dishes`}
                              className="p-1.5 text-[#78857D] hover:text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md cursor-pointer transition-colors shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
