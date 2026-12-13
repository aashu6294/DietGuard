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

async function querySearchLogSnapshots() {
  const colRef = collection(db, SEARCH_LOGS_COLLECTION);
  try {
    // Document IDs are sl-${Date.now()}-..., so descending documentId() is chronological
    return await getDocs(
      query(colRef, orderBy(documentId(), 'desc'), limit(100)),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/permission|insufficient/i.test(msg)) {
      throw err;
    }
    // Index-free fallback for Firestore Enterprise Edition databases without custom indexes
    return await getDocs(query(colRef, limit(250)));
  }
}

export async function fetchAdminSearchLogs(): Promise<AdminSearchActivitySummary> {
  try {
    const snap = await querySearchLogSnapshots();

    const rawLogs: SearchLogEntry[] = [];

    for (const docSnap of snap.docs) {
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

      rawLogs.push({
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
        createdAtMs: toMillis(data.createdAt),
      });
    }

    rawLogs.sort((a, b) => b.createdAtMs - a.createdAtMs);
    const logs = rawLogs.slice(0, 100);

    let cacheHits = 0;
    let liveCalls = 0;
    let guestSearches = 0;
    let signedInSearches = 0;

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

    return {
      logs,
      totalLogs: logs.length,
      cacheHits,
      liveCalls,
      guestSearches,
      signedInSearches,
      modeCounts,
      dietCounts,
      topCities,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.LIST, SEARCH_LOGS_COLLECTION);
    }
    throw error;
  }
}
