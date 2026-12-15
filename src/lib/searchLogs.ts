import {
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
} from 'firebase/firestore';
import {
  ALLERGEN_OPTIONS,
  type AdminSearchActivitySummary,
  type AllergenId,
  type DietType,
  type SearchLogEntry,
  type SearchMode,
} from '../types';
import {
  db,
  ensureAnonymousSession,
  handleFirestoreError,
  isVerifiedGoogleUser,
  OperationType,
} from './firebase';

const SEARCH_LOGS_COLLECTION = 'searchLogs';
export const RESTAURANT_MENU_DISH_CAP = 24;
const DEFAULT_PAGE_SIZE = 200;

function cleanStr(value: string | undefined | null, maxLen: number): string {
  return (value || '').trim().slice(0, maxLen);
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

function buildAllergenSummary(
  allergens: AllergenId[],
  customAllergens: string[],
): { count: number; summary: string } {
  const standardLabels = allergens
    .map((id) => ALLERGEN_OPTIONS.find((opt) => opt.id === id)?.label || id)
    .filter(Boolean);
  const customLabels = customAllergens
    .map((item) => item.trim())
    .filter(Boolean);
  const combined = [...standardLabels, ...customLabels];
  return {
    count: Math.min(20, combined.length),
    summary: combined.join(', ').slice(0, 200),
  };
}

export interface LogSearchActivityInput {
  mode: SearchMode;
  queryText: string;
  city: string;
  diet: DietType;
  dairyFree: boolean;
  allergens: AllergenId[];
  customAllergens: string[];
  source: 'live' | 'firestore';
  resultCount?: number;
}

export async function logSearchActivity(
  input: LogSearchActivityInput,
): Promise<void> {
  try {
    const user = await ensureAnonymousSession();
    if (!user) return;

    const verified = isVerifiedGoogleUser(user);
    const isGuest = !verified;
    const logId = `sl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const queryText = cleanStr(input.queryText, 160) || 'Search';
    const city = cleanStr(input.city, 120);
    const { count: allergenCount, summary: allergenSummary } =
      buildAllergenSummary(input.allergens, input.customAllergens);

    const payload: Record<string, unknown> = {
      actorUid: user.uid,
      isGuest,
      mode: input.mode,
      queryText,
      city,
      diet: input.diet,
      dairyFree: Boolean(input.dairyFree),
      allergenCount,
      allergenSummary,
      source: input.source,
      createdAt: serverTimestamp(),
    };

    if (
      typeof input.resultCount === 'number' &&
      Number.isFinite(input.resultCount)
    ) {
      payload.resultCount = Math.max(
        0,
        Math.min(100, Math.round(input.resultCount)),
      );
    }

    if (!isGuest) {
      const email = cleanStr(user.email, 200);
      const name = cleanStr(user.displayName, 120);
      if (email) {
        payload.userEmail = email;
      }
      if (name) {
        payload.userName = name;
      }
    }

    await setDoc(doc(db, SEARCH_LOGS_COLLECTION, logId), payload);
  } catch (error) {
    console.warn(
      'Background search activity log skipped:',
      error instanceof Error ? error.message : error,
    );
  }
}

export function summarizeSearchLogs(
  inputLogs: SearchLogEntry[],
  hasMore = false,
  nextCursorId?: string,
): AdminSearchActivitySummary {
  const deduped = new Map<string, SearchLogEntry>();
  for (const item of inputLogs) {
    deduped.set(item.id, item);
  }
  const logs = Array.from(deduped.values()).sort(
    (a, b) => b.createdAtMs - a.createdAtMs,
  );

  let cacheHits = 0;
  let liveCalls = 0;
  let guestSearches = 0;
  let signedInSearches = 0;
  let menuAuditCount = 0;
  let menuCapHits = 0;
  let menuDishSum = 0;

  const modeCounts: Record<SearchMode, number> = {
    food: 0,
    restaurant: 0,
    city: 0,
    scan: 0,
  };

  const dietCounts: Record<DietType, number> = {
    'lacto-ovo-vegetarian': 0,
    'lacto-vegetarian': 0,
    swaminarayan: 0,
    jain: 0,
  };

  const cityMap = new Map<string, { label: string; count: number }>();

  for (const entry of logs) {
    if (entry.source === 'firestore') cacheHits += 1;
    else liveCalls += 1;

    if (entry.isGuest) guestSearches += 1;
    else signedInSearches += 1;

    modeCounts[entry.mode] += 1;
    dietCounts[entry.diet] += 1;

    if (
      entry.mode === 'restaurant' &&
      typeof entry.resultCount === 'number' &&
      Number.isFinite(entry.resultCount)
    ) {
      menuAuditCount += 1;
      menuDishSum += entry.resultCount;
      if (entry.resultCount >= RESTAURANT_MENU_DISH_CAP) {
        menuCapHits += 1;
      }
    }

    if (entry.city) {
      const key = entry.city.toLowerCase();
      const existing = cityMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        cityMap.set(key, { label: entry.city, count: 1 });
      }
    }
  }

  const topCities = Array.from(cityMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((item) => ({ city: item.label, count: item.count }));

  const avgMenuDishes =
    menuAuditCount > 0 ? Math.round((menuDishSum / menuAuditCount) * 10) / 10 : null;

  return {
    logs,
    totalLogs: logs.length,
    cacheHits,
    liveCalls,
    guestSearches,
    signedInSearches,
    menuAuditCount,
    menuCapHits,
    avgMenuDishes,
    hasMore,
    nextCursorId,
    modeCounts,
    dietCounts,
    topCities,
  };
}

function mapDocToSearchLogEntry(
  docSnap: { id: string; data: () => Record<string, unknown> },
): SearchLogEntry {
  const data = docSnap.data();
  const mode: SearchMode =
    data.mode === 'food' ||
    data.mode === 'restaurant' ||
    data.mode === 'city' ||
    data.mode === 'scan'
      ? data.mode
      : 'food';
  const diet: DietType =
    data.diet === 'lacto-ovo-vegetarian' ||
    data.diet === 'lacto-vegetarian' ||
    data.diet === 'swaminarayan' ||
    data.diet === 'jain'
      ? data.diet
      : 'lacto-vegetarian';
  const source: 'live' | 'firestore' =
    data.source === 'firestore' ? 'firestore' : 'live';
  const isGuest = Boolean(data.isGuest);
  const city = typeof data.city === 'string' ? data.city.trim() : '';
  const resultCount =
    typeof data.resultCount === 'number' && Number.isFinite(data.resultCount)
      ? Math.max(0, Math.round(data.resultCount))
      : undefined;

  return {
    id: docSnap.id,
    actorUid: typeof data.actorUid === 'string' ? data.actorUid : '',
    isGuest,
    userEmail: typeof data.userEmail === 'string' ? data.userEmail : undefined,
    userName: typeof data.userName === 'string' ? data.userName : undefined,
    mode,
    queryText: typeof data.queryText === 'string' ? data.queryText : '',
    city,
    diet,
    dairyFree: Boolean(data.dairyFree),
    allergenCount:
      typeof data.allergenCount === 'number' ? data.allergenCount : 0,
    allergenSummary:
      typeof data.allergenSummary === 'string' ? data.allergenSummary : '',
    source,
    resultCount,
    createdAtMs: toMillis(data.createdAt),
  };
}

async function querySearchLogSnapshots(options?: {
  afterDocId?: string;
  pageSize?: number;
}) {
  const colRef = collection(db, SEARCH_LOGS_COLLECTION);
  const pageSize = Math.max(10, Math.min(250, options?.pageSize ?? DEFAULT_PAGE_SIZE));
  try {
    // Document IDs are sl-${Date.now()}-..., so descending documentId() is chronological
    const q = options?.afterDocId
      ? query(
          colRef,
          orderBy(documentId(), 'desc'),
          startAfter(options.afterDocId),
          limit(pageSize + 1),
        )
      : query(colRef, orderBy(documentId(), 'desc'), limit(pageSize + 1));
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const nextCursorId = hasMore ? docs[docs.length - 1]?.id : undefined;
    return { docs, hasMore, nextCursorId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/permission|insufficient/i.test(msg)) {
      throw err;
    }
    if (options?.afterDocId) {
      return { docs: [], hasMore: false, nextCursorId: undefined };
    }
    // Index-free fallback for Firestore Enterprise Edition databases without custom indexes
    const fallbackSnap = await getDocs(query(colRef, limit(250)));
    return { docs: fallbackSnap.docs, hasMore: false, nextCursorId: undefined };
  }
}

export async function fetchAdminSearchLogs(options?: {
  afterDocId?: string;
  pageSize?: number;
}): Promise<AdminSearchActivitySummary> {
  try {
    const { docs, hasMore, nextCursorId } = await querySearchLogSnapshots(options);
    const entries = docs.map((docSnap) => mapDocToSearchLogEntry(docSnap));
    return summarizeSearchLogs(entries, hasMore, nextCursorId);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.LIST, SEARCH_LOGS_COLLECTION);
    }
    throw error;
  }
}
