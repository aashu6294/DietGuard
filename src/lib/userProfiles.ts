import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import type {
  AdminInsightsSummary,
  AdminUserInsight,
  SavedDish,
  SavedRestaurant,
  TopSavedRestaurantStat,
} from '../types';
import {
  sanitizeAllergenPrefs,
  type SavedAllergenPrefs,
} from './dietaryPrefs';
import {
  db,
  handleFirestoreError,
  isVerifiedGoogleUser,
  OperationType,
} from './firebase';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

export async function upsertUserProfile(
  user: User,
  savedCount: number,
  savedDishCount?: number,
  allergenPrefs?: SavedAllergenPrefs,
): Promise<void> {
  if (!isVerifiedGoogleUser(user) || !user.email) return;
  const uid = user.uid;
  const docPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const safeEmail = user.email.trim().slice(0, 200);
  const safeName = (user.displayName || '').trim().slice(0, 120);
  const safeCount = Math.max(0, Math.min(100, Math.floor(savedCount)));
  const safeDishCount =
    typeof savedDishCount === 'number' && Number.isFinite(savedDishCount)
      ? Math.max(0, Math.min(200, Math.floor(savedDishCount)))
      : undefined;
  const safePrefs = allergenPrefs
    ? sanitizeAllergenPrefs(allergenPrefs)
    : undefined;

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const createPayload: Record<string, unknown> = {
        uid,
        email: safeEmail,
        displayName: safeName,
        savedCount: safeCount,
        createdAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
      };
      if (safeDishCount !== undefined) {
        createPayload.savedDishCount = safeDishCount;
      }
      if (safePrefs) {
        createPayload.allergens = safePrefs.allergens;
        createPayload.dairyFree = safePrefs.dairyFree;
        createPayload.customAllergens = safePrefs.customAllergens;
      }
      await setDoc(ref, createPayload);
    } else {
      const updatePayload: Record<string, unknown> = {
        email: safeEmail,
        displayName: safeName,
        savedCount: safeCount,
        lastSeenAt: serverTimestamp(),
      };
      if (safeDishCount !== undefined) {
        updatePayload.savedDishCount = safeDishCount;
      }
      if (safePrefs) {
        updatePayload.allergens = safePrefs.allergens;
        updatePayload.dairyFree = safePrefs.dairyFree;
        updatePayload.customAllergens = safePrefs.customAllergens;
      }
      await updateDoc(ref, updatePayload);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.WRITE, docPath);
      } catch {
        // Non-blocking: never interrupt user flow
      }
    }
  }
}

export async function fetchAdminUserSavedList(
  uid: string,
): Promise<SavedRestaurant[]> {
  const colPath = `users/${uid}/savedRestaurants`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'savedRestaurants'), limit(100)),
    );
    const items: SavedRestaurant[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const restaurantName = String(data.restaurantName || '').trim();
      if (!restaurantName) return;
      items.push({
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
    return items.sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
    throw error;
  }
}

export async function fetchAdminUserSavedDishes(
  uid: string,
): Promise<SavedDish[]> {
  const colPath = `users/${uid}/savedDishes`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'savedDishes'), limit(200)),
    );
    const items: SavedDish[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const dishName = String(data.dishName || '').trim();
      const restaurantName = String(data.restaurantName || '').trim();
      if (!dishName || !restaurantName) return;
      items.push({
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
    return items.sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
    throw error;
  }
}

export async function fetchAdminInsights(): Promise<AdminInsightsSummary> {
  const usersPath = 'users';
  let usersSnap;
  try {
    usersSnap = await getDocs(query(collection(db, 'users'), limit(100)));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      handleFirestoreError(error, OperationType.LIST, usersPath);
    }
    throw error;
  }

  const rawUsers: AdminUserInsight[] = [];
  usersSnap.forEach((docSnap) => {
    const data = docSnap.data();
    rawUsers.push({
      uid: String(data.uid || docSnap.id),
      email: String(data.email || ''),
      displayName: String(data.displayName || ''),
      savedCount:
        typeof data.savedCount === 'number' && Number.isFinite(data.savedCount)
          ? Math.max(0, Math.floor(data.savedCount))
          : 0,
      savedDishCount:
        typeof data.savedDishCount === 'number' &&
        Number.isFinite(data.savedDishCount)
          ? Math.max(0, Math.floor(data.savedDishCount))
          : 0,
      createdAtMs: toMillis(data.createdAt),
      lastSeenAtMs: toMillis(data.lastSeenAt),
      savedRestaurants: [],
      savedDishes: [],
      savesLoaded: false,
    });
  });

  rawUsers.sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);

  const usersToLoad = rawUsers.slice(0, 40);
  await Promise.allSettled(
    usersToLoad.map(async (userItem) => {
      try {
        const [restaurants, dishes] = await Promise.all([
          userItem.savedCount > 0
            ? fetchAdminUserSavedList(userItem.uid)
            : Promise.resolve([]),
          userItem.savedDishCount > 0
            ? fetchAdminUserSavedDishes(userItem.uid)
            : Promise.resolve([]),
        ]);
        userItem.savedRestaurants = restaurants;
        userItem.savedCount = restaurants.length;
        userItem.savedDishes = dishes;
        userItem.savedDishCount = dishes.length;
        userItem.savesLoaded = true;
      } catch {
        userItem.savesLoaded = false;
      }
    }),
  );

  const aggMap = new Map<string, TopSavedRestaurantStat>();
  let totalCloudSaves = 0;
  let totalCloudSavedDishes = 0;

  for (const userItem of rawUsers) {
    if (userItem.savesLoaded) {
      totalCloudSaves += userItem.savedRestaurants.length;
      totalCloudSavedDishes += userItem.savedDishes.length;
      for (const saved of userItem.savedRestaurants) {
        const normKey = `${saved.restaurantName.toLowerCase().trim()}::${(saved.city || saved.address || '').toLowerCase().trim()}`;
        const existing = aggMap.get(normKey);
        if (existing) {
          existing.saveCount += 1;
          if (!existing.mapsUrl && saved.mapsUrl) existing.mapsUrl = saved.mapsUrl;
        } else {
          aggMap.set(normKey, {
            key: normKey,
            restaurantName: saved.restaurantName,
            cuisine: saved.cuisine,
            city: saved.city,
            address: saved.address,
            mapsUrl: saved.mapsUrl,
            saveCount: 1,
          });
        }
      }
    } else {
      totalCloudSaves += userItem.savedCount;
      totalCloudSavedDishes += userItem.savedDishCount;
    }
  }

  const topRestaurants = Array.from(aggMap.values()).sort(
    (a, b) =>
      b.saveCount - a.saveCount ||
      a.restaurantName.localeCompare(b.restaurantName),
  );

  return {
    users: rawUsers,
    topRestaurants,
    totalUsers: rawUsers.length,
    totalCloudSaves,
    totalCloudSavedDishes,
    uniqueRestaurants: topRestaurants.length,
  };
}
