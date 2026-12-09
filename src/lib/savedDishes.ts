import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { SavedDish } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

const LOCAL_STORAGE_KEY = 'dietguard_saved_dishes_v1';

function slugifyPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildSavedDishId(
  restaurantName: string,
  dishName: string,
  cityOrAddress?: string,
): string {
  const restSlug = slugifyPart(restaurantName).slice(0, 42) || 'restaurant';
  const dishSlug = slugifyPart(dishName).slice(0, 44) || 'dish';
  const locSlug = slugifyPart(cityOrAddress || '').slice(0, 20);
  const combined = locSlug
    ? `sd-${restSlug}-${dishSlug}-${locSlug}`
    : `sd-${restSlug}-${dishSlug}`;
  return combined.slice(0, 118);
}

function isValidSavedDishId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_\-]{1,120}$/.test(id);
}

function sortNewestFirst(items: SavedDish[]): SavedDish[] {
  return [...items].sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
}

export function loadLocalSavedDishes(): SavedDish[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cleaned: SavedDish[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const dishName = typeof obj.dishName === 'string' ? obj.dishName.trim() : '';
      const restaurantName =
        typeof obj.restaurantName === 'string' ? obj.restaurantName.trim() : '';
      if (!dishName || !restaurantName) continue;
      const restaurantAddress =
        typeof obj.restaurantAddress === 'string' ? obj.restaurantAddress.trim() : '';
      const city = typeof obj.city === 'string' ? obj.city.trim() : '';
      const rawId =
        typeof obj.id === 'string' && isValidSavedDishId(obj.id)
          ? obj.id
          : buildSavedDishId(restaurantName, dishName, city || restaurantAddress);
      cleaned.push({
        id: rawId,
        restaurantName: restaurantName.slice(0, 160),
        restaurantAddress: (restaurantAddress || city || 'Saved location').slice(0, 240),
        city: (city || restaurantAddress || 'Saved area').slice(0, 120),
        dishName: dishName.slice(0, 160),
        safetyStatus: obj.safetyStatus === 'modifiable' ? 'modifiable' : 'safe',
        modificationNote:
          typeof obj.modificationNote === 'string'
            ? obj.modificationNote.trim().slice(0, 400)
            : '',
        placeId:
          typeof obj.placeId === 'string' && obj.placeId.trim()
            ? obj.placeId.trim().slice(0, 160)
            : undefined,
        savedAtMs:
          typeof obj.savedAtMs === 'number' && Number.isFinite(obj.savedAtMs)
            ? obj.savedAtMs
            : Date.now(),
      });
    }
    return sortNewestFirst(cleaned);
  } catch {
    return [];
  }
}

export function saveLocalSavedDishes(items: SavedDish[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      LOCAL_STORAGE_KEY,
      JSON.stringify(sortNewestFirst(items).slice(0, 200)),
    );
  } catch {
    // Ignore storage quota or private-mode write errors
  }
}

function buildSanitizedMutableFields(item: SavedDish): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    restaurantName: (item.restaurantName || 'Restaurant').trim().slice(0, 160),
    restaurantAddress: (
      item.restaurantAddress ||
      item.city ||
      'Saved location'
    )
      .trim()
      .slice(0, 240),
    city: (item.city || item.restaurantAddress || 'Saved area')
      .trim()
      .slice(0, 120),
    dishName: (item.dishName || 'Saved Dish').trim().slice(0, 160),
    safetyStatus: item.safetyStatus === 'modifiable' ? 'modifiable' : 'safe',
    modificationNote: (item.modificationNote || '').trim().slice(0, 400),
  };

  if (item.placeId && item.placeId.trim()) {
    payload.placeId = item.placeId.trim().slice(0, 160);
  }

  return payload;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

export async function fetchCloudSavedDishes(uid: string): Promise<SavedDish[]> {
  const colPath = `users/${uid}/savedDishes`;
  try {
    const q = query(
      collection(db, 'users', uid, 'savedDishes'),
      where('ownerId', '==', uid),
      limit(200),
    );
    const snap = await getDocs(q);
    const results: SavedDish[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const dishName = String(data.dishName || '').trim();
      const restaurantName = String(data.restaurantName || '').trim();
      if (!dishName || !restaurantName) return;
      results.push({
        id: docSnap.id,
        restaurantName,
        restaurantAddress: String(data.restaurantAddress || ''),
        city: String(data.city || ''),
        dishName,
        safetyStatus: data.safetyStatus === 'modifiable' ? 'modifiable' : 'safe',
        modificationNote: String(data.modificationNote || ''),
        placeId: typeof data.placeId === 'string' ? data.placeId : undefined,
        savedAtMs: toMillis(data.savedAt),
      });
    });
    return sortNewestFirst(results);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch {
        return [];
      }
    }
    return [];
  }
}

export async function upsertCloudSavedDish(
  uid: string,
  item: SavedDish,
): Promise<boolean> {
  if (!isValidSavedDishId(item.id)) return false;
  const docPath = `users/${uid}/savedDishes/${item.id}`;
  const ref = doc(db, 'users', uid, 'savedDishes', item.id);
  const mutableFields = buildSanitizedMutableFields(item);

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        ...mutableFields,
        savedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, mutableFields);
    }
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.WRITE, docPath);
      } catch {
        return false;
      }
    }
    return false;
  }
}

export async function deleteCloudSavedDish(
  uid: string,
  savedDishId: string,
): Promise<boolean> {
  if (!isValidSavedDishId(savedDishId)) return false;
  const docPath = `users/${uid}/savedDishes/${savedDishId}`;
  const ref = doc(db, 'users', uid, 'savedDishes', savedDishId);

  try {
    await deleteDoc(ref);
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.DELETE, docPath);
      } catch {
        return false;
      }
    }
    return false;
  }
}

export async function mergeLocalAndCloudSavedDishes(
  uid: string,
  localItems: SavedDish[],
): Promise<SavedDish[]> {
  const cloudItems = await fetchCloudSavedDishes(uid);
  const byId = new Map<string, SavedDish>();

  for (const item of cloudItems) {
    byId.set(item.id, item);
  }

  const missingInCloud: SavedDish[] = [];
  for (const local of localItems) {
    if (!byId.has(local.id)) {
      byId.set(local.id, local);
      missingInCloud.push(local);
    }
  }

  if (missingInCloud.length > 0) {
    await Promise.allSettled(
      missingInCloud.map((item) => upsertCloudSavedDish(uid, item)),
    );
  }

  const merged = sortNewestFirst(Array.from(byId.values())).slice(0, 200);
  saveLocalSavedDishes(merged);
  return merged;
}
