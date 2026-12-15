import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import type { CachedRestaurantMenu } from '../types';
import {
  db,
  ensureAnonymousSession,
  handleFirestoreError,
  isAdminUser,
  OperationType,
} from './firebase';
import { mergeTaggedDishes, normalizeTaggedDishes } from './dietEvaluator';

// 29 days in ms — stays safely beneath the 30-day (2592000000 ms) server-side rule ceiling (Google Maps ToS max)
const CACHE_TTL_MS = 29 * 24 * 60 * 60 * 1000;
const COLLECTION = 'restaurantMenus';

function isValidMenuId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(id);
}

function toMillis(val: unknown): number | undefined {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return undefined;
}

export async function getCachedRestaurantMenu(
  candidateIds: string[],
): Promise<CachedRestaurantMenu | null> {
  const validIds = candidateIds.filter(isValidMenuId);
  if (validIds.length === 0) return null;

  const now = Date.now();

  for (const menuId of validIds) {
    const docPath = `${COLLECTION}/${menuId}`;
    try {
      const snap = await getDoc(doc(db, COLLECTION, menuId));
      if (!snap.exists()) continue;

      const data = snap.data();
      const expiresAtMs = Number(data.expiresAtMs || 0);
      if (expiresAtMs <= now) {
        continue;
      }

      const dishes = normalizeTaggedDishes(data.dishes);
      if (dishes.length === 0) continue;

      return {
        menuId,
        restaurantName: String(data.restaurantName || ''),
        address: String(data.address || ''),
        cuisine: String(data.cuisine || 'Restaurant'),
        overview: String(data.overview || ''),
        placeId: typeof data.placeId === 'string' ? data.placeId : undefined,
        mapsUrl: typeof data.mapsUrl === 'string' ? data.mapsUrl : undefined,
        menuSource:
          data.menuSource === 'camera' || data.menuSource === 'web'
            ? data.menuSource
            : undefined,
        dishes,
        expiresAtMs,
        updatedAtMs: toMillis(data.updatedAt) ?? toMillis(data.createdAt),
        createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/permission|insufficient/i.test(msg)) {
        try {
          handleFirestoreError(error, OperationType.GET, docPath);
        } catch {
          // Do not block live search if cache read fails
          return null;
        }
      }
      // Network/offline error: fall back cleanly to live search
      return null;
    }
  }

  return null;
}

function buildSanitizedWriteFields(menu: CachedRestaurantMenu) {
  const dishes = normalizeTaggedDishes(menu.dishes).slice(0, 80);
  const expiresAtMs = Math.floor(Date.now() + CACHE_TTL_MS);

  const payload: Record<string, unknown> = {
    restaurantName: (menu.restaurantName || 'Restaurant').trim().slice(0, 160),
    address: (menu.address || 'Nearest operating branch').trim().slice(0, 240),
    cuisine: (menu.cuisine || 'Restaurant').trim().slice(0, 80),
    overview: (
      menu.overview || 'Structured ingredient menu breakdown for dietary screening.'
    )
      .trim()
      .slice(0, 600),
    menuSource: menu.menuSource === 'camera' ? 'camera' : 'web',
    dishes,
    expiresAtMs,
  };

  if (menu.placeId && menu.placeId.trim()) {
    payload.placeId = menu.placeId.trim().slice(0, 160);
  }
  if (menu.mapsUrl && menu.mapsUrl.trim()) {
    payload.mapsUrl = menu.mapsUrl.trim().slice(0, 500);
  }

  return payload;
}

export async function saveCachedRestaurantMenu(
  menu: CachedRestaurantMenu,
  extraAliasIds: string[] = [],
): Promise<'saved' | 'skipped-auth' | 'skipped-fresh' | 'error'> {
  const user = await ensureAnonymousSession();
  if (!user) {
    return 'skipped-auth';
  }

  const targetIds = Array.from(
    new Set([menu.menuId, ...extraAliasIds].filter(isValidMenuId)),
  );
  if (targetIds.length === 0 || menu.dishes.length === 0) {
    return 'error';
  }

  const baseFields = buildSanitizedWriteFields(menu);
  if (!Array.isArray(baseFields.dishes) || baseFields.dishes.length === 0) {
    return 'error';
  }

  let savedAny = false;
  let skippedFresh = false;

  for (const menuId of targetIds) {
    const docPath = `${COLLECTION}/${menuId}`;
    const ref = doc(db, COLLECTION, menuId);

    try {
      const existingSnap = await getDoc(ref);

      if (!existingSnap.exists()) {
        await setDoc(ref, {
          ...baseFields,
          createdBy: user.uid,
          updatedBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        savedAny = true;
      } else {
        const existingData = existingSnap.data();
        const isOwner = existingData.createdBy === user.uid;
        const isExpired = Number(existingData.expiresAtMs || 0) <= Date.now();
        const isAdmin = isAdminUser(user);

        if (isAdmin || isOwner || isExpired) {
          await updateDoc(ref, {
            ...baseFields,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          });
          savedAny = true;
        } else {
          skippedFresh = true;
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/permission|insufficient/i.test(msg)) {
        try {
          handleFirestoreError(error, OperationType.WRITE, docPath);
        } catch {
          return savedAny ? 'saved' : 'error';
        }
      }
      return savedAny ? 'saved' : 'error';
    }
  }

  if (savedAny) return 'saved';
  if (skippedFresh) return 'skipped-fresh';
  return 'error';
}

export interface SaveScannedMenuResult {
  status: 'created' | 'merged' | 'already-covered' | 'skipped-auth' | 'error';
  mergedMenu?: CachedRestaurantMenu;
  addedCount: number;
  totalCount: number;
}

export async function saveOrMergeScannedMenu(
  menu: CachedRestaurantMenu,
  extraAliasIds: string[] = [],
): Promise<SaveScannedMenuResult> {
  const user = await ensureAnonymousSession();
  if (!user) {
    return { status: 'skipped-auth', addedCount: 0, totalCount: menu.dishes.length };
  }

  const normalizedIncoming = normalizeTaggedDishes(menu.dishes).slice(0, 80);
  const targetIds = Array.from(
    new Set([menu.menuId, ...extraAliasIds].filter(isValidMenuId)),
  );
  if (targetIds.length === 0 || normalizedIncoming.length === 0) {
    return { status: 'error', addedCount: 0, totalCount: 0 };
  }

  const cameraMenu: CachedRestaurantMenu = {
    ...menu,
    menuSource: 'camera',
    dishes: normalizedIncoming,
  };

  let createdAny = false;
  let mergedAny = false;
  let alreadyCovered = false;
  let bestAddedCount = 0;
  let finalMenu: CachedRestaurantMenu = cameraMenu;

  for (const menuId of targetIds) {
    const docPath = `${COLLECTION}/${menuId}`;
    const ref = doc(db, COLLECTION, menuId);

    try {
      const existingSnap = await getDoc(ref);

      if (!existingSnap.exists()) {
        const baseFields = buildSanitizedWriteFields({ ...cameraMenu, menuId });
        await setDoc(ref, {
          ...baseFields,
          createdBy: user.uid,
          updatedBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdAny = true;
      } else {
        const existingData = existingSnap.data();
        const existingDishes = normalizeTaggedDishes(existingData.dishes);
        const isOwner = existingData.createdBy === user.uid;
        const isExpired = Number(existingData.expiresAtMs || 0) <= Date.now();
        const isAdmin = isAdminUser(user);
        const { dishes: combinedDishes, addedCount } = mergeTaggedDishes(
          existingDishes,
          normalizedIncoming,
          80,
        );
        const expiresAtMs = Math.floor(Date.now() + CACHE_TTL_MS);

        if (combinedDishes.length > existingDishes.length) {
          // Strictly additive merge — allowed for any authenticated user (or owner/expired)
          await updateDoc(ref, {
            dishes: combinedDishes,
            menuSource: 'camera',
            expiresAtMs,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          });
          mergedAny = true;
          bestAddedCount = Math.max(bestAddedCount, addedCount);
          finalMenu = {
            ...cameraMenu,
            menuId,
            dishes: combinedDishes,
            expiresAtMs,
            updatedAtMs: Date.now(),
          };
        } else if (isAdmin || isOwner || isExpired) {
          const baseFields = buildSanitizedWriteFields({
            ...cameraMenu,
            menuId,
            dishes: combinedDishes,
          });
          await updateDoc(ref, {
            ...baseFields,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          });
          mergedAny = true;
          finalMenu = {
            ...cameraMenu,
            menuId,
            dishes: combinedDishes,
            expiresAtMs,
            updatedAtMs: Date.now(),
          };
        } else {
          alreadyCovered = true;
          finalMenu = {
            ...cameraMenu,
            menuId,
            dishes: existingDishes,
            expiresAtMs: Number(existingData.expiresAtMs || expiresAtMs),
            updatedAtMs: toMillis(existingData.updatedAt) ?? Date.now(),
          };
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/permission|insufficient/i.test(msg)) {
        try {
          handleFirestoreError(error, OperationType.WRITE, docPath);
        } catch {
          // Continue cleanly if one alias write fails
        }
      }
    }
  }

  if (mergedAny) {
    return {
      status: 'merged',
      mergedMenu: finalMenu,
      addedCount: bestAddedCount,
      totalCount: finalMenu.dishes.length,
    };
  }
  if (createdAny) {
    return {
      status: 'created',
      mergedMenu: finalMenu,
      addedCount: finalMenu.dishes.length,
      totalCount: finalMenu.dishes.length,
    };
  }
  if (alreadyCovered) {
    return {
      status: 'already-covered',
      mergedMenu: finalMenu,
      addedCount: 0,
      totalCount: finalMenu.dishes.length,
    };
  }
  return { status: 'error', addedCount: 0, totalCount: normalizedIncoming.length };
}

