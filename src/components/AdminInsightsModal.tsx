import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Heart,
  Lightbulb,
  Mail,
  MapPin,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  User,
  Users,
  X,
} from 'lucide-react';
import { deleteAdminFeedback, fetchAdminFeedback } from '../lib/feedback';
import { toSafeHttpUrl } from '../lib/safeUrl';
import {
  fetchAdminSearchLogs,
  RESTAURANT_MENU_DISH_CAP,
  summarizeSearchLogs,
} from '../lib/searchLogs';
import {
  fetchAdminInsights,
  fetchAdminUserSavedDishes,
  fetchAdminUserSavedList,
} from '../lib/userProfiles';
import {
  DIET_DEFINITIONS,
  type AdminFeedbackSummary,
  type AdminInsightsSummary,
  type AdminSearchActivitySummary,
  type DietType,
  type FeedbackCategory,
  type SearchMode,
} from '../types';

interface AdminInsightsModalProps {
  isOpen: boolean;
  onClose: () => void;
  adminEmail: string;
}

const MODE_LABELS: Record<SearchMode, string> = {
  food: 'Find Dish',
  restaurant: 'Menu Details',
  city: 'Explore City',
  scan: 'Scan Menu',
};

const DIET_ORDER: DietType[] = [
  'jain',
  'swaminarayan',
  'lacto-vegetarian',
  'lacto-ovo-vegetarian',
];

const FEEDBACK_CATEGORY_META: Record<
  FeedbackCategory,
  { label: string; badgeClass: string; icon: typeof AlertTriangle }
> = {
  'ingredient-issue': {
    label: 'Wrong Ingredient / Menu Info',
    badgeClass: 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]',
    icon: AlertTriangle,
  },
  'feature-idea': {
    label: 'Feature Idea',
    badgeClass: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]',
    icon: Lightbulb,
  },
  general: {
    label: 'General Feedback',
    badgeClass: 'bg-[#F3F5F3] border-[#DCE2DD] text-[#3C4A42]',
    icon: MessageSquare,
  },
};

export function AdminInsightsModal({
  isOpen,
  onClose,
  adminEmail,
}: AdminInsightsModalProps) {
  const [tab, setTab] = useState<'users' | 'top' | 'activity' | 'feedback'>('users');
  const [summary, setSummary] = useState<AdminInsightsSummary | null>(null);
  const [searchSummary, setSearchSummary] =
    useState<AdminSearchActivitySummary | null>(null);
  const [feedbackSummary, setFeedbackSummary] =
    useState<AdminFeedbackSummary | null>(null);
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | FeedbackCategory>('all');
  const [audienceFilter, setAudienceFilter] = useState<'all' | 'signed-in' | 'anonymous'>('all');
  const [modeFilter, setModeFilter] = useState<'all' | SearchMode>('all');
  const [activitySearch, setActivitySearch] = useState('');
  const [isLoadingMoreLogs, setIsLoadingMoreLogs] = useState(false);
  const [deletingFeedbackId, setDeletingFeedbackId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchErrorMsg, setSearchErrorMsg] = useState<string | null>(null);
  const [feedbackErrorMsg, setFeedbackErrorMsg] = useState<string | null>(null);
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [loadingUid, setLoadingUid] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setSearchErrorMsg(null);
    setFeedbackErrorMsg(null);

    const [insightsRes, searchLogsRes, feedbackRes] = await Promise.allSettled([
      fetchAdminInsights(),
      fetchAdminSearchLogs(),
      fetchAdminFeedback(),
    ]);

    if (insightsRes.status === 'fulfilled') {
      setSummary(insightsRes.value);
    } else {
      setErrorMsg(
        insightsRes.reason instanceof Error
          ? insightsRes.reason.message
          : 'Unable to load admin user insights right now.',
      );
    }

    if (searchLogsRes.status === 'fulfilled') {
      setSearchSummary(searchLogsRes.value);
    } else {
      setSearchErrorMsg(
        searchLogsRes.reason instanceof Error
          ? searchLogsRes.reason.message
          : 'Unable to load search activity right now.',
      );
    }

    if (feedbackRes.status === 'fulfilled') {
      setFeedbackSummary(feedbackRes.value);
    } else {
      setFeedbackErrorMsg(
        feedbackRes.reason instanceof Error
          ? feedbackRes.reason.message
          : 'Unable to load user feedback right now.',
      );
    }

    setIsLoading(false);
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

  const handleDeleteFeedback = async (feedbackId: string) => {
    setDeletingFeedbackId(feedbackId);
    setFeedbackErrorMsg(null);
    try {
      await deleteAdminFeedback(feedbackId);
      setFeedbackSummary((prev) => {
        if (!prev) return prev;
        const removed = prev.items.find((item) => item.id === feedbackId);
        const remaining = prev.items.filter((item) => item.id !== feedbackId);
        const nextCounts = { ...prev.categoryCounts };
        if (removed) {
          nextCounts[removed.category] = Math.max(
            0,
            nextCounts[removed.category] - 1,
          );
        }
        return {
          items: remaining,
          totalCount: remaining.length,
          categoryCounts: nextCounts,
        };
      });
    } catch (err) {
      setFeedbackErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not delete feedback note right now.',
      );
    } finally {
      setDeletingFeedbackId(null);
    }
  };

  const handleLoadMoreLogs = async () => {
    if (!searchSummary?.hasMore || !searchSummary.nextCursorId || isLoadingMoreLogs) {
      return;
    }
    setIsLoadingMoreLogs(true);
    setSearchErrorMsg(null);
    try {
      const nextPage = await fetchAdminSearchLogs({
        afterDocId: searchSummary.nextCursorId,
      });
      setSearchSummary((prev) => {
        if (!prev) return nextPage;
        return summarizeSearchLogs(
          [...prev.logs, ...nextPage.logs],
          nextPage.hasMore,
          nextPage.nextCursorId,
        );
      });
    } catch (err) {
      setSearchErrorMsg(
        err instanceof Error ? err.message : 'Unable to load older searches right now.',
      );
    } finally {
      setIsLoadingMoreLogs(false);
    }
  };

  if (!isOpen) return null;

  const cacheHitRate =
    searchSummary && searchSummary.totalLogs > 0
      ? Math.round((searchSummary.cacheHits / searchSummary.totalLogs) * 100)
      : 0;

  const trimmedActivitySearch = activitySearch.trim().toLowerCase();
  const filteredSearchLogs = searchSummary
    ? searchSummary.logs.filter((log) => {
        if (audienceFilter === 'signed-in' && log.isGuest) return false;
        if (audienceFilter === 'anonymous' && !log.isGuest) return false;
        if (modeFilter !== 'all' && log.mode !== modeFilter) return false;
        if (trimmedActivitySearch) {
          const haystack = [
            log.queryText,
            log.city,
            log.userName || '',
            log.userEmail || '',
            log.actorUid,
            log.allergenSummary,
            DIET_DEFINITIONS[log.diet].label,
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(trimmedActivitySearch)) return false;
        }
        return true;
      })
    : [];

  const filteredFeedbackItems = feedbackSummary
    ? feedbackFilter === 'all'
      ? feedbackSummary.items
      : feedbackSummary.items.filter((item) => item.category === feedbackFilter)
    : [];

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
      <div className="bg-white w-full max-w-5xl max-h-[88vh] rounded-2xl border border-[#DCE2DD] shadow-2xl flex flex-col overflow-hidden">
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
        <div className="px-6 py-4 bg-[#F9FAF8] border-b border-[#E4E7E4] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 tabular-nums">
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-[11px] text-[#55635B]">Signed-Up Users</p>
            <p className="text-xl font-bold text-[#141B17] mt-0.5">
              {summary ? summary.totalUsers : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-[11px] text-[#55635B]">Saved Spots</p>
            <p className="text-xl font-bold text-[#14532D] mt-0.5">
              {summary ? summary.totalCloudSaves : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-[11px] text-[#55635B]">Saved Dishes</p>
            <p className="text-xl font-bold text-[#14532D] mt-0.5">
              {summary ? summary.totalCloudSavedDishes : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-[11px] text-[#55635B]">Unique Spots</p>
            <p className="text-xl font-bold text-[#141B17] mt-0.5">
              {summary ? summary.uniqueRestaurants : '—'}
            </p>
          </div>
          <div className="bg-white border border-[#DCE2DD] rounded-xl p-3">
            <p className="text-[11px] text-[#55635B]">Recent Searches</p>
            <p className="text-xl font-bold text-[#141B17] mt-0.5">
              {searchSummary ? searchSummary.totalLogs : '—'}
            </p>
            {searchSummary ? (
              <p className="text-[10px] text-[#55635B] mt-0.5 truncate">
                {searchSummary.cacheHits} cached · {searchSummary.liveCalls} live
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setTab('feedback')}
            className="text-left bg-white border border-[#DCE2DD] hover:border-[#14532D] rounded-xl p-3 transition-colors cursor-pointer"
          >
            <p className="text-[11px] text-[#55635B]">Feedback Notes</p>
            <p className="text-xl font-bold text-[#141B17] mt-0.5">
              {feedbackSummary ? feedbackSummary.totalCount : '—'}
            </p>
            {feedbackSummary && feedbackSummary.categoryCounts['ingredient-issue'] > 0 ? (
              <p className="text-[10px] font-medium text-[#B45309] mt-0.5 truncate">
                {feedbackSummary.categoryCounts['ingredient-issue']} menu{' '}
                {feedbackSummary.categoryCounts['ingredient-issue'] === 1
                  ? 'flag'
                  : 'flags'}
              </p>
            ) : null}
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-[#E4E7E4] flex items-center gap-5 text-sm font-medium overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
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
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'top'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <TrendingUp className="w-4 h-4" aria-hidden="true" />
            <span>Most-Saved ({summary?.uniqueRestaurants ?? 0})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('activity')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'activity'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <Activity className="w-4 h-4" aria-hidden="true" />
            <span>Search Activity ({searchSummary?.totalLogs ?? 0})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('feedback')}
            className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'feedback'
                ? 'border-[#14532D] text-[#141B17] font-semibold'
                : 'border-transparent text-[#55635B] hover:text-[#141B17]'
            }`}
          >
            <MessageSquare className="w-4 h-4" aria-hidden="true" />
            <span>Feedback ({feedbackSummary?.totalCount ?? 0})</span>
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

          {searchErrorMsg ? (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] break-words"
            >
              <span className="font-semibold">Search Activity error:</span>{' '}
              {searchErrorMsg}
            </div>
          ) : null}

          {feedbackErrorMsg ? (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] break-words"
            >
              <span className="font-semibold">Feedback error:</span>{' '}
              {feedbackErrorMsg}
            </div>
          ) : null}

          {isLoading &&
          ((tab === 'users' && !summary) ||
            (tab === 'top' && !summary) ||
            (tab === 'activity' && !searchSummary) ||
            (tab === 'feedback' && !feedbackSummary)) ? (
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
                                          {toSafeHttpUrl(rest.mapsUrl) ? (
                                            <a
                                              href={toSafeHttpUrl(rest.mapsUrl)}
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
                      {toSafeHttpUrl(item.mapsUrl) ? (
                        <a
                          href={toSafeHttpUrl(item.mapsUrl)}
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

          {!isLoading && searchSummary && tab === 'activity' ? (
            searchSummary.totalLogs === 0 ? (
              <div className="text-center py-10 px-4 bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl">
                <p className="text-sm font-semibold text-[#141B17]">
                  No searches recorded yet
                </p>
                <p className="text-xs text-[#55635B] mt-1 max-w-md mx-auto">
                  Every search run by an anonymous visitor or signed-in user will appear in this table with query details, diet filter, dish count, and cache status.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Summary Breakdown Row */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                  <div className="bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl p-3.5 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55635B]">
                      Source &amp; Audience
                    </p>
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#4A554E]">Cache Hits</span>
                        <span className="font-semibold text-[#14532D]">
                          {searchSummary.cacheHits} ({cacheHitRate}%)
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#4A554E]">Live AI Calls</span>
                        <span className="font-semibold text-[#141B17]">
                          {searchSummary.liveCalls}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-[#E4E7E4]">
                        <span className="text-[#4A554E]">Signed-In / Anonymous</span>
                        <span className="font-semibold text-[#141B17]">
                          {searchSummary.signedInSearches} / {searchSummary.guestSearches}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl p-3.5 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55635B]">
                      By Diet Profile
                    </p>
                    <div className="space-y-1 text-xs">
                      {DIET_ORDER.map((dietKey) => (
                        <div
                          key={dietKey}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="text-[#4A554E] truncate">
                            {DIET_DEFINITIONS[dietKey].label}
                          </span>
                          <span className="font-semibold text-[#141B17]">
                            {searchSummary.dietCounts[dietKey]}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl p-3.5 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55635B]">
                      Menu Depth &amp; Top Cities
                    </p>
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#E4E7E4]">
                        <span className="text-[#4A554E]">
                          Hit {RESTAURANT_MENU_DISH_CAP}-Dish Cap
                        </span>
                        {searchSummary.menuAuditCount > 0 ? (
                          <span className="font-semibold text-[#92400E]">
                            {searchSummary.menuCapHits}/{searchSummary.menuAuditCount}
                            {searchSummary.avgMenuDishes !== null
                              ? ` · avg ${searchSummary.avgMenuDishes}`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#78857D]">
                            Starts on new menu searches
                          </span>
                        )}
                      </div>
                      {searchSummary.topCities.length === 0 ? (
                        <p className="text-xs text-[#78857D]">
                          No city data yet.
                        </p>
                      ) : (
                        searchSummary.topCities.slice(0, 2).map((item) => (
                          <div
                            key={item.city}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className="text-[#4A554E] truncate">
                              {item.city}
                            </span>
                            <span className="font-semibold text-[#141B17]">
                              {item.count}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="pt-1 border-t border-[#E4E7E4] flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#55635B]">
                      <span>Dish: {searchSummary.modeCounts.food}</span>
                      <span>Menu: {searchSummary.modeCounts.restaurant}</span>
                      <span>City: {searchSummary.modeCounts.city}</span>
                      <span>Scan: {searchSummary.modeCounts.scan}</span>
                    </div>
                  </div>
                </div>

                {/* Activity Table Filters */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                    <button
                      type="button"
                      onClick={() => setAudienceFilter('all')}
                      className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                        audienceFilter === 'all'
                          ? 'bg-[#14532D] border-[#14532D] text-white'
                          : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#14532D]'
                      }`}
                    >
                      All Activity ({searchSummary.totalLogs})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAudienceFilter('signed-in')}
                      className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                        audienceFilter === 'signed-in'
                          ? 'bg-[#14532D] border-[#14532D] text-white'
                          : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#14532D]'
                      }`}
                    >
                      Signed-In ({searchSummary.signedInSearches})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAudienceFilter('anonymous')}
                      className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                        audienceFilter === 'anonymous'
                          ? 'bg-[#14532D] border-[#14532D] text-white'
                          : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#14532D]'
                      }`}
                    >
                      Anonymous ({searchSummary.guestSearches})
                    </button>
                  </div>

                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <select
                      aria-label="Filter by search mode"
                      value={modeFilter}
                      onChange={(e) =>
                        setModeFilter(e.target.value as 'all' | SearchMode)
                      }
                      className="px-2.5 py-1.5 text-xs font-medium text-[#141B17] bg-white border border-[#D4DCD5] rounded-lg focus:outline-none focus:border-[#14532D]"
                    >
                      <option value="all">All Modes</option>
                      <option value="city">Explore City</option>
                      <option value="restaurant">Menu Details</option>
                      <option value="food">Find Dish</option>
                      <option value="scan">Scan Menu</option>
                    </select>

                    <div className="relative flex-1 sm:w-56">
                      <Search
                        className="w-3.5 h-3.5 text-[#78857D] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={activitySearch}
                        onChange={(e) => setActivitySearch(e.target.value)}
                        placeholder="Filter query, city, or user…"
                        aria-label="Filter activity table"
                        className="w-full pl-8 pr-3 py-1.5 text-xs text-[#141B17] bg-white border border-[#D4DCD5] rounded-lg focus:outline-none focus:border-[#14532D]"
                      />
                    </div>
                  </div>
                </div>

                {/* Structured Search Activity Table */}
                {filteredSearchLogs.length === 0 ? (
                  <p className="text-sm text-[#55635B] text-center py-8 bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl">
                    No search activity matches the selected filters.
                  </p>
                ) : (
                  <div className="border border-[#DCE2DD] rounded-xl overflow-hidden bg-white">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#F9FAF8] border-b border-[#E4E7E4] text-[11px] font-semibold uppercase tracking-wide text-[#55635B]">
                            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">
                              User
                            </th>
                            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">
                              Mode
                            </th>
                            <th scope="col" className="py-2.5 px-3">
                              Search &amp; Location
                            </th>
                            <th scope="col" className="py-2.5 px-3">
                              Diet &amp; Exclusions
                            </th>
                            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">
                              Results
                            </th>
                            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">
                              Source
                            </th>
                            <th scope="col" className="py-2.5 px-3 whitespace-nowrap text-right">
                              When
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EDF0ED]">
                          {filteredSearchLogs.map((log) => {
                            const shortSession = log.actorUid
                              ? `#${log.actorUid.slice(-5)}`
                              : '';
                            const hitDishCap =
                              log.mode === 'restaurant' &&
                              typeof log.resultCount === 'number' &&
                              log.resultCount >= RESTAURANT_MENU_DISH_CAP;

                            return (
                              <tr
                                key={log.id}
                                className="hover:bg-[#FAFBF9] align-top transition-colors"
                              >
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  {log.isGuest ? (
                                    <div>
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F3F5F3] border border-[#DCE2DD] text-[11px] font-semibold text-[#3C4A42]">
                                        <User className="w-3 h-3" aria-hidden="true" />
                                        Anonymous
                                      </span>
                                      {shortSession ? (
                                        <p className="text-[10px] font-mono text-[#78857D] mt-0.5">
                                          Session {shortSession}
                                        </p>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <div className="max-w-[180px]">
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F3F8F4] border border-[#B8D4BE] text-[11px] font-semibold text-[#14532D]">
                                        <User className="w-3 h-3" aria-hidden="true" />
                                        Signed-In
                                      </span>
                                      <p className="font-medium text-[#141B17] truncate mt-0.5">
                                        {log.userName || log.userEmail || 'Signed-in user'}
                                      </p>
                                      {log.userName && log.userEmail ? (
                                        <p className="text-[10px] text-[#55635B] truncate">
                                          {log.userEmail}
                                        </p>
                                      ) : null}
                                    </div>
                                  )}
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded bg-[#F3F5F3] border border-[#DCE2DD] text-[11px] font-semibold text-[#3C4A42]">
                                    {MODE_LABELS[log.mode]}
                                  </span>
                                </td>

                                <td className="py-2.5 px-3 min-w-[180px] max-w-[260px]">
                                  <p className="font-semibold text-[#141B17] break-words">
                                    {log.queryText}
                                  </p>
                                  {log.city ? (
                                    <p className="inline-flex items-center gap-1 text-[11px] text-[#55635B] mt-0.5">
                                      <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span className="break-words">{log.city}</span>
                                    </p>
                                  ) : null}
                                </td>

                                <td className="py-2.5 px-3 min-w-[150px] max-w-[220px]">
                                  <p className="font-medium text-[#14532D]">
                                    {DIET_DEFINITIONS[log.diet].label}
                                    {log.dairyFree ? ' · Dairy-Free' : ''}
                                  </p>
                                  {log.allergenSummary ? (
                                    <p className="text-[11px] text-[#92400E] break-words mt-0.5">
                                      Avoid: {log.allergenSummary}
                                    </p>
                                  ) : null}
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                                  {typeof log.resultCount === 'number' ? (
                                    log.mode === 'restaurant' || log.mode === 'scan' ? (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                          hitDishCap
                                            ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                                            : 'bg-[#FAFBF9] border-[#DCE2DD] text-[#141B17]'
                                        }`}
                                      >
                                        {log.resultCount}{' '}
                                        {log.resultCount === 1 ? 'dish' : 'dishes'}
                                        {hitDishCap ? ' · Cap' : ''}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FAFBF9] border border-[#DCE2DD] text-[11px] font-semibold text-[#141B17]">
                                        {log.resultCount}{' '}
                                        {log.resultCount === 1 ? 'spot' : 'spots'}
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-[#78857D]">—</span>
                                  )}
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  {log.source === 'firestore' ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F3F8F4] border border-[#B8D4BE] text-[11px] font-semibold text-[#14532D]">
                                      <Database className="w-3 h-3" aria-hidden="true" />
                                      Cache
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FAFBF9] border border-[#DCE2DD] text-[11px] font-semibold text-[#4A554E]">
                                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                                      Live AI
                                    </span>
                                  )}
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap text-right text-[11px] text-[#55635B] tabular-nums">
                                  {new Date(log.createdAtMs).toLocaleString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="px-3.5 py-2.5 bg-[#F9FAF8] border-t border-[#E4E7E4] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#55635B] tabular-nums">
                      <span>
                        Showing {filteredSearchLogs.length} of {searchSummary.totalLogs} loaded searches
                      </span>
                      {searchSummary.hasMore ? (
                        <button
                          type="button"
                          onClick={() => void handleLoadMoreLogs()}
                          disabled={isLoadingMoreLogs}
                          className="px-3 py-1 font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          {isLoadingMoreLogs ? 'Loading…' : 'Load older searches'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            )
          ) : null}

          {!isLoading && feedbackSummary && tab === 'feedback' ? (
            feedbackSummary.totalCount === 0 ? (
              <div className="text-center py-10 px-4 bg-[#FAFBF9] border border-[#DCE2DD] rounded-xl">
                <p className="text-sm font-semibold text-[#141B17]">
                  No user feedback yet
                </p>
                <p className="text-xs text-[#55635B] mt-1 max-w-md mx-auto">
                  Notes submitted via the top Feedback button or the bottom-of-results strip will appear here automatically with any attached search context.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Category Filter Bar */}
                <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                  <button
                    type="button"
                    onClick={() => setFeedbackFilter('all')}
                    className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                      feedbackFilter === 'all'
                        ? 'bg-[#14532D] border-[#14532D] text-white'
                        : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#14532D]'
                    }`}
                  >
                    All ({feedbackSummary.totalCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackFilter('ingredient-issue')}
                    className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                      feedbackFilter === 'ingredient-issue'
                        ? 'bg-[#B45309] border-[#B45309] text-white'
                        : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E] hover:border-[#B45309]'
                    }`}
                  >
                    Menu / Ingredient ({feedbackSummary.categoryCounts['ingredient-issue']})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackFilter('feature-idea')}
                    className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                      feedbackFilter === 'feature-idea'
                        ? 'bg-[#15803D] border-[#15803D] text-white'
                        : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D] hover:border-[#15803D]'
                    }`}
                  >
                    Feature Ideas ({feedbackSummary.categoryCounts['feature-idea']})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackFilter('general')}
                    className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                      feedbackFilter === 'general'
                        ? 'bg-[#3C4A42] border-[#3C4A42] text-white'
                        : 'bg-[#FAFBF9] border-[#D4DCD5] text-[#3C4A42] hover:border-[#3C4A42]'
                    }`}
                  >
                    General ({feedbackSummary.categoryCounts.general})
                  </button>
                </div>

                {filteredFeedbackItems.length === 0 ? (
                  <p className="text-sm text-[#55635B] text-center py-8">
                    No feedback notes in this category yet.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {filteredFeedbackItems.map((item) => {
                      const meta = FEEDBACK_CATEGORY_META[item.category];
                      const CatIcon = meta.icon;
                      const replyEmail = item.contactEmail || item.userEmail;
                      return (
                        <li
                          key={item.id}
                          className="bg-white border border-[#DCE2DD] rounded-xl p-4 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${meta.badgeClass}`}
                              >
                                <CatIcon className="w-3 h-3" aria-hidden="true" />
                                {meta.label}
                              </span>
                              <span className="text-[11px] text-[#78857D]">
                                {item.entryPoint === 'results'
                                  ? 'From search results'
                                  : 'From header / footer'}
                              </span>
                            </div>

                            <div className="flex items-center gap-2.5">
                              <span className="text-[11px] text-[#78857D] tabular-nums">
                                {new Date(item.createdAtMs).toLocaleString([], {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDeleteFeedback(item.id)}
                                disabled={deletingFeedbackId === item.id}
                                title="Delete feedback note"
                                aria-label="Delete feedback note"
                                className="p-1.5 text-[#78857D] hover:text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md transition-colors cursor-pointer disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          <p className="text-sm text-[#141B17] leading-relaxed whitespace-pre-wrap break-words">
                            {item.message}
                          </p>

                          {item.contextSummary ? (
                            <div className="px-3 py-2 rounded-lg bg-[#F3F8F4] border border-[#CFE2D3] text-xs text-[#3C4A42]">
                              <span className="font-semibold text-[#14532D]">
                                Context:{' '}
                              </span>
                              {item.contextSummary}
                            </div>
                          ) : null}

                          <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#55635B]">
                            <span className="inline-flex items-center gap-1">
                              <User className="w-3 h-3 shrink-0" aria-hidden="true" />
                              {item.isGuest
                                ? 'Guest visitor'
                                : item.userName
                                  ? `${item.userName} (${item.userEmail || 'Signed in'})`
                                  : item.userEmail || 'Signed-in user'}
                            </span>
                            {replyEmail ? (
                              <a
                                href={`mailto:${encodeURIComponent(replyEmail)}`}
                                className="inline-flex items-center gap-1 text-[#14532D] font-medium hover:underline"
                              >
                                <Mail className="w-3 h-3 shrink-0" aria-hidden="true" />
                                Reply: {replyEmail}
                              </a>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )
          ) : null}
        </div>

        {/* Footer Note */}
        <div className="px-6 py-3 bg-[#F9FAF8] border-t border-[#E4E7E4] text-[11px] text-[#55635B]">
          Saved lists include Google-signed-in users only. Search Activity and Feedback include notes from both guests and signed-in users.
        </div>
      </div>
    </div>
  );
}
