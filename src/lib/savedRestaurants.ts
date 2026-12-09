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
import type { SavedRestaurant } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

const LOCAL_STORAGE_KEY = 'dietguard_saved_restaurants_v1';

function slugifyPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildSavedRestaurantId(
  restaurantName: string,
  cityOrAddress?: string,
  placeId?: string,
): string {
  if (placeId) {
    const cleanPlace = placeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
    if (cleanPlace.length > 0) {
      return `sr-p-${cleanPlace}`;
    }
  }
  const nameSlug = slugifyPart(restaurantName).slice(0, 56) || 'restaurant';
  const locSlug = slugifyPart(cityOrAddress || '').slice(0, 44);
  const combined = locSlug ? `sr-${nameSlug}-${locSlug}` : `sr-${nameSlug}`;
  return combined.slice(0, 118);
}

function isValidSavedId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_\-]{1,120}$/.test(id);
}

function sortNewestFirst(items: SavedRestaurant[]): SavedRestaurant[] {
  return [...items].sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
}

export function loadLocalSavedRestaurants(): SavedRestaurant[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cleaned: SavedRestaurant[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const name = typeof obj.restaurantName === 'string' ? obj.restaurantName.trim() : '';
      if (!name) continue;
      const address = typeof obj.address === 'string' ? obj.address.trim() : '';
      const city = typeof obj.city === 'string' ? obj.city.trim() : '';
      const placeId = typeof obj.placeId === 'string' && obj.placeId.trim() ? obj.placeId.trim() : undefined;
      const rawId = typeof obj.id === 'string' && isValidSavedId(obj.id)
        ? obj.id
        : buildSavedRestaurantId(name, city || address, placeId);
      cleaned.push({
        id: rawId,
        restaurantName: name.slice(0, 160),
        address: (address || city || 'Saved location').slice(0, 240),
        cuisine: (typeof obj.cuisine === 'string' && obj.cuisine.trim() ? obj.cuisine.trim() : 'Restaurant').slice(0, 80),
        city: (city || address || 'Saved area').slice(0, 120),
        placeId: placeId?.slice(0, 160),
        mapsUrl: typeof obj.mapsUrl === 'string' && obj.mapsUrl.trim() ? obj.mapsUrl.trim().slice(0, 500) : undefined,
        notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim().slice(0, 240) : undefined,
        savedAtMs: typeof obj.savedAtMs === 'number' && Number.isFinite(obj.savedAtMs) ? obj.savedAtMs : Date.now(),
      });
    }
    return sortNewestFirst(cleaned);
  } catch {
    return [];
  }
}

export function saveLocalSavedRestaurants(items: SavedRestaurant[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sortNewestFirst(items).slice(0, 100)));
  } catch {
    // Ignore storage quota or private-mode write errors
  }
}

function buildSanitizedMutableFields(item: SavedRestaurant): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    restaurantName: (item.restaurantName || 'Saved Restaurant').trim().slice(0, 160),
    address: (item.address || item.city || 'Saved location').trim().slice(0, 240),
    cuisine: (item.cuisine || 'Restaurant').trim().slice(0, 80),
    city: (item.city || item.address || 'Saved area').trim().slice(0, 120),
  };

  if (item.placeId && item.placeId.trim()) {
    payload.placeId = item.placeId.trim().slice(0, 160);
  }
  if (item.mapsUrl && item.mapsUrl.trim()) {
    payload.mapsUrl = item.mapsUrl.trim().slice(0, 500);
  }
  if (item.notes && item.notes.trim()) {
    payload.notes = item.notes.trim().slice(0, 240);
  }

  return payload;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

export async function fetchCloudSavedRestaurants(uid: string): Promise<SavedRestaurant[]> {
  const colPath = `users/${uid}/savedRestaurants`;
  try {
    const q = query(
      collection(db, 'users', uid, 'savedRestaurants'),
      where('ownerId', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    const results: SavedRestaurant[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const restaurantName = String(data.restaurantName || '').trim();
      if (!restaurantName) return;
      results.push({
        id: docSnap.id,
        restaurantName,
        address: String(data.address || ''),
        cuisine: String(data.cuisine || 'Restaurant'),
        city: String(data.city || ''),
        placeId: typeof data.placeId === 'string' ? data.placeId : undefined,
        mapsUrl: typeof data.mapsUrl === 'string' ? data.mapsUrl : undefined,
        notes: typeof data.notes === 'string' ? data.notes : undefined,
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

export async function upsertCloudSavedRestaurant(
  uid: string,
  item: SavedRestaurant,
): Promise<boolean> {
  if (!isValidSavedId(item.id)) return false;
  const docPath = `users/${uid}/savedRestaurants/${item.id}`;
  const ref = doc(db, 'users', uid, 'savedRestaurants', item.id);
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

export async function deleteCloudSavedRestaurant(
  uid: string,
  savedId: string,
): Promise<boolean> {
  if (!isValidSavedId(savedId)) return false;
  const docPath = `users/${uid}/savedRestaurants/${savedId}`;
  const ref = doc(db, 'users', uid, 'savedRestaurants', savedId);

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

export async function mergeLocalAndCloudSaved(
  uid: string,
  localItems: SavedRestaurant[],
): Promise<SavedRestaurant[]> {
  const cloudItems = await fetchCloudSavedRestaurants(uid);
  const byId = new Map<string, SavedRestaurant>();

  for (const item of cloudItems) {
    byId.set(item.id, item);
  }

  const missingInCloud: SavedRestaurant[] = [];
  for (const local of localItems) {
    if (!byId.has(local.id)) {
      byId.set(local.id, local);
      missingInCloud.push(local);
    }
  }

  if (missingInCloud.length > 0) {
    await Promise.allSettled(
      missingInCloud.map((item) => upsertCloudSavedRestaurant(uid, item)),
    );
  }

  const merged = sortNewestFirst(Array.from(byId.values())).slice(0, 100);
  saveLocalSavedRestaurants(merged);
  return merged;
}
