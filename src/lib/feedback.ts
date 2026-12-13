import {
  collection,
  deleteDoc,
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
import type {
  AdminFeedbackSummary,
  DietType,
  FeedbackCategory,
  FeedbackEntryPoint,
  SearchMode,
  UserFeedbackEntry,
} from '../types';
import {
  db,
  ensureAnonymousSession,
  handleFirestoreError,
  isVerifiedGoogleUser,
  OperationType,
} from './firebase';

const FEEDBACK_COLLECTION = 'feedback';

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

export interface SubmitFeedbackInput {
  category: FeedbackCategory;
  message: string;
  entryPoint: FeedbackEntryPoint;
  contactEmail?: string;
  contextSummary?: string;
  contextMode?: SearchMode;
  contextDiet?: DietType;
}

export async function submitUserFeedback(
  input: SubmitFeedbackInput,
): Promise<void> {
  const message = cleanStr(input.message, 1500);
  if (!message) {
    throw new Error('Please enter a short note before submitting.');
  }

  const user = await ensureAnonymousSession();
  if (!user) {
    throw new Error(
      'Unable to start a session right now. Please refresh the page and try again.',
    );
  }

  const verified = isVerifiedGoogleUser(user);
  const isGuest = !verified;
  const feedbackId = `fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const docPath = `${FEEDBACK_COLLECTION}/${feedbackId}`;

  const payload: Record<string, unknown> = {
    actorUid: user.uid,
    isGuest,
    category: input.category,
    message,
    entryPoint: input.entryPoint,
    createdAt: serverTimestamp(),
  };

  if (!isGuest) {
    const email = cleanStr(user.email, 200);
    const name = cleanStr(user.displayName, 120);
    if (email) payload.userEmail = email;
    if (name) payload.userName = name;
  }

  const contactEmail = cleanStr(input.contactEmail, 200);
  if (contactEmail) {
    payload.contactEmail = contactEmail;
  }

  const contextSummary = cleanStr(input.contextSummary, 280);
  if (contextSummary) {
    payload.contextSummary = contextSummary;
  }
  if (
    input.contextMode === 'food' ||
    input.contextMode === 'restaurant' ||
    input.contextMode === 'city' ||
    input.contextMode === 'scan'
  ) {
    payload.contextMode = input.contextMode;
  }
  if (
    input.contextDiet === 'lacto-ovo-vegetarian' ||
    input.contextDiet === 'lacto-vegetarian' ||
    input.contextDiet === 'swaminarayan' ||
    input.contextDiet === 'jain'
  ) {
    payload.contextDiet = input.contextDiet;
  }

  try {
    await setDoc(doc(db, FEEDBACK_COLLECTION, feedbackId), payload);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
    throw error;
  }
}

async function queryFeedbackSnapshots() {
  const colRef = collection(db, FEEDBACK_COLLECTION);
  try {
    return await getDocs(
      query(colRef, orderBy(documentId(), 'desc'), limit(100)),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/permission|insufficient/i.test(msg)) {
      throw err;
    }
    return await getDocs(query(colRef, limit(250)));
  }
}

export async function fetchAdminFeedback(): Promise<AdminFeedbackSummary> {
  try {
    const snap = await queryFeedbackSnapshots();
    const rawItems: UserFeedbackEntry[] = [];

    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      const category: FeedbackCategory =
        data.category === 'ingredient-issue' ||
        data.category === 'feature-idea' ||
        data.category === 'general'
          ? data.category
          : 'general';
      const entryPoint: FeedbackEntryPoint =
        data.entryPoint === 'results' ? 'results' : 'header';
      const contextMode: SearchMode | undefined =
        data.contextMode === 'food' ||
        data.contextMode === 'restaurant' ||
        data.contextMode === 'city' ||
        data.contextMode === 'scan'
          ? data.contextMode
          : undefined;
      const contextDiet: DietType | undefined =
        data.contextDiet === 'lacto-ovo-vegetarian' ||
        data.contextDiet === 'lacto-vegetarian' ||
        data.contextDiet === 'swaminarayan' ||
        data.contextDiet === 'jain'
          ? data.contextDiet
          : undefined;

      rawItems.push({
        id: docSnap.id,
        actorUid: typeof data.actorUid === 'string' ? data.actorUid : '',
        isGuest: Boolean(data.isGuest),
        userEmail: typeof data.userEmail === 'string' ? data.userEmail : undefined,
        userName: typeof data.userName === 'string' ? data.userName : undefined,
        contactEmail:
          typeof data.contactEmail === 'string' ? data.contactEmail : undefined,
        category,
        message: typeof data.message === 'string' ? data.message : '',
        entryPoint,
        contextSummary:
          typeof data.contextSummary === 'string'
            ? data.contextSummary
            : undefined,
        contextMode,
        contextDiet,
        createdAtMs: toMillis(data.createdAt),
      });
    }

    rawItems.sort((a, b) => b.createdAtMs - a.createdAtMs);
    const items = rawItems.slice(0, 100);

    const categoryCounts: Record<FeedbackCategory, number> = {
      'ingredient-issue': 0,
      'feature-idea': 0,
      general: 0,
    };

    for (const item of items) {
      categoryCounts[item.category] += 1;
    }

    return {
      items,
      totalCount: items.length,
      categoryCounts,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.LIST, FEEDBACK_COLLECTION);
    }
    throw error;
  }
}

export async function deleteAdminFeedback(feedbackId: string): Promise<void> {
  const docPath = `${FEEDBACK_COLLECTION}/${feedbackId}`;
  try {
    await deleteDoc(doc(db, FEEDBACK_COLLECTION, feedbackId));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
    throw error;
  }
}
