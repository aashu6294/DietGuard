import { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import {
  fetchAdminInsights,
  fetchAdminUserSavedDishes,
  fetchAdminUserSavedList,
} from '../lib/userProfiles';
import type { AdminInsightsSummary } from '../types';

interface AdminInsightsModalProps {
  isOpen: boolean;
  onClose: () => void;
  adminEmail: string;
}

export function AdminInsightsModal({
  isOpen,
  onClose,
  adminEmail,
}: AdminInsightsModalProps) {
  const [tab, setTab] = useState<'top' | 'users'>('users');
  const [summary, setSummary] = useState<AdminInsightsSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [loadingUid, setLoadingUid] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAdminInsights();
      setSummary(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load admin insights right now.',
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadData();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, loadData, onClose]);

  const handleToggleUserExpand = async (uid: string, savesLoaded: boolean) => {
    if (expandedUid === uid) {
      setExpandedUid(null);
      return;
    }
    setExpandedUid(uid);
    if (!savesLoaded && summary) {
      setLoadingUid(uid);
      try {
        const [restaurants, dishes] = await Promise.all([
          fetchAdminUserSavedList(uid),
          fetchAdminUserSavedDishes(uid),
        ]);
        setSummary((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            users: prev.users.map((u) =>
              u.uid === uid
                ? {
                    ...u,
                    savedRestaurants: restaurants,
                    savedCount: restaurants.length,
                    savedDishes: dishes,
                    savedDishCount: dishes.length,
                    savesLoaded: true,
                  }
                : u,
            ),
          };
        });
      } catch {
        // Keep existing state if lazy load fails
      } finally {
        setLoadingUid(null);
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141B17]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-insights-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-3xl max-h-[88vh] rounded-2xl border border-[#DCE2DD] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E4E7E4] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#F3F8F4] border border-[#B8D4BE] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-[#14532D]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-insights-title"
                className="font-serif text-lg sm:text-xl font-semibold text-[#141B17]"
              >
                Admin Insights
              </h2>
              <p className="text-xs text-[#55635B] truncate">
                Private view for {adminEmail}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3C4A42] bg-[#FAFBF9] border border-[#D4DCD5] hover:border-[#14532D] hover:text-[#14532D] rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close admin insights"
              className="p-2 text-[#55635B] hover:text-[#141B17] hover:bg-[#F3F5F3] rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Metrics Strip */}
        <div className="px-6 py-4 bg-[#F9FAF8] border-b border-[#E4E7E4] grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-xs text-[#55635B]">Signed-Up Users</p>
            <p className="text-xl font-bold text-[#141B17] mt-0.5">
              {summary ? summary.totalUsers : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-xs text-[#55635B]">Saved Restaurants</p>
            <p className="text-xl font-bold text-[#14532D] mt-0.5">
              {summary ? summary.totalCloudSaves : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-xs text-[#55635B]">Saved Dishes</p>
            <p className="text-xl font-bold text-[#14532D] mt-0.5">
              {summary ? summary.totalCloudSavedDishes : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-xs text-[#55635B]">Unique Spots</p>
            <p className="text-xl font-bold text-[#141B17] mt-0.5">
              {summary ? summary.uniqueRestaurants : '—'}
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-[#E4E7E4] flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors cursor-pointer ${
              tab === 'users'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <Users className="w-4 h-4" aria-hidden="true" />
            <span>Signed-Up Users ({summary?.totalUsers ?? 0})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('top')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors cursor-pointer ${
              tab === 'top'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <TrendingUp className="w-4 h-4" aria-hidden="true" />
            <span>Most-Saved Restaurants ({summary?.uniqueRestaurants ?? 0})</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {errorMsg ? (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
            >
              {errorMsg}
            </div>
          ) : null}

          {isLoading && !summary ? (
            <div className="space-y-3 animate-pulse">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-16 bg-[#F3F5F3] rounded-xl border border-[#E4E7E4]"
                />
              ))}
            </div>
          ) : null}

          {!isLoading && summary && tab === 'users' ? (
            summary.users.length === 0 ? (
              <p className="text-sm text-[#55635B] text-center py-8">
                No Google-authenticated users have signed in yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {summary.users.map((u) => {
                  const isExpanded = expandedUid === u.uid;
                  return (
                    <li
                      key={u.uid}
                      className="bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl overflow-hidden"
                    >
                      <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#141B17] truncate">
                            {u.displayName || u.email}
                          </p>
                          <p className="text-xs text-[#4A554E] truncate">
                            {u.email}
                          </p>
                          <p className="text-[11px] text-[#78857D] mt-1">
                            Joined {new Date(u.createdAtMs).toLocaleDateString()} · Last active{' '}
                            {new Date(u.lastSeenAtMs).toLocaleDateString()}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleUserExpand(u.uid, u.savesLoaded)
                          }
                          className="self-start sm:self-auto inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                        >
                          <span className="inline-flex items-center gap-1">
                            <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                            {u.savedCount}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Heart className="w-3.5 h-3.5" aria-hidden="true" />
                            {u.savedDishCount}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>

                      {isExpanded ? (
                        <div className="px-4 pb-4 pt-3 border-t border-[#E4E7E4] bg-white space-y-3">
                          {loadingUid === u.uid ? (
                            <p className="text-xs text-[#55635B] py-2">
                              Loading saved items…
                            </p>
                          ) : (
                            <>
                              <div>
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55635B] mb-1.5">
                                  Saved Restaurants ({u.savedRestaurants.length})
                                </p>
                                {u.savedRestaurants.length === 0 ? (
                                  <p className="text-xs text-[#78857D]">
                                    No restaurants saved yet.
                                  </p>
                                ) : (
                                  <ul className="divide-y divide-[#EDF0ED]">
                                    {u.savedRestaurants.map((rest) => (
                                      <li
                                        key={rest.id}
                                        className="py-1.5 flex items-start justify-between gap-3 text-xs"
                                      >
                                        <div className="min-w-0">
                                          <p className="font-semibold text-[#141B17]">
                                            {rest.restaurantName}
                                          </p>
                                          <p className="text-[#55635B]">
                                            {rest.cuisine}
                                            {rest.city ? ` · ${rest.city}` : ''}
                                          </p>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0 text-[#78857D]">
                                          <span>
                                            {new Date(rest.savedAtMs).toLocaleDateString()}
                                          </span>
                                          {rest.mapsUrl ? (
                                            <a
                                              href={rest.mapsUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="text-[#14532D] hover:underline inline-flex items-center gap-0.5"
                                            >
                                              Maps
                                              <ExternalLink
                                                className="w-3 h-3"
                                                aria-hidden="true"
                                              />
                                            </a>
                                          ) : null}
                                        </div>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>

                              <div className="pt-2 border-t border-[#EDF0ED]">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55635B] mb-1.5">
                                  Saved Dishes ({u.savedDishes.length})
                                </p>
                                {u.savedDishes.length === 0 ? (
                                  <p className="text-xs text-[#78857D]">
                                    No dishes saved yet.
                                  </p>
                                ) : (
                                  <ul className="divide-y divide-[#EDF0ED]">
                                    {u.savedDishes.map((dish) => (
                                      <li
                                        key={dish.id}
                                        className="py-1.5 flex items-start justify-between gap-3 text-xs"
                                      >
                                        <div className="min-w-0">
                                          <p className="font-semibold text-[#141B17]">
                                            {dish.dishName}{' '}
                                            <span className="font-normal text-[#55635B]">
                                              at {dish.restaurantName}
                                            </span>
                                          </p>
                                          {dish.modificationNote ? (
                                            <p className="text-[#92400E]">
                                              Tweak: {dish.modificationNote}
                                            </p>
                                          ) : null}
                                        </div>
                                        <span className="shrink-0 text-[#78857D]">
                                          {new Date(dish.savedAtMs).toLocaleDateString()}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )
          ) : null}

          {!isLoading && summary && tab === 'top' ? (
            summary.topRestaurants.length === 0 ? (
              <p className="text-sm text-[#55635B] text-center py-8">
                No restaurants have been saved to the cloud yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#EDF0ED] border border-[#DCE2DD] rounded-xl overflow-hidden bg-white">
                {summary.topRestaurants.map((item, idx) => (
                  <li
                    key={item.key}
                    className="p-4 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="text-xs font-mono font-semibold text-[#55635B] pt-0.5 tabular-nums">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#141B17] truncate">
                          {item.restaurantName}
                        </p>
                        <p className="text-xs text-[#55635B] truncate">
                          {item.cuisine}
                          {item.city ? ` · ${item.city}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {item.mapsUrl ? (
                        <a
                          href={item.mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-medium text-[#14532D] hover:underline inline-flex items-center gap-1"
                        >
                          Maps
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : null}
                      <span className="px-2.5 py-1 rounded-md bg-[#F3F8F4] border border-[#B8D4BE] text-xs font-semibold text-[#14532D] tabular-nums">
                        {item.saveCount}{' '}
                        {item.saveCount === 1 ? 'save' : 'saves'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </div>

        {/* Footer Note */}
        <div className="px-6 py-3 bg-[#F9FAF8] border-t border-[#E4E7E4] text-[11px] text-[#55635B]">
          Includes Google-signed-in users only. Visitors who continue without signing in keep saved restaurants and dishes privately in their own browser.
        </div>
      </div>
    </div>
  );
}
