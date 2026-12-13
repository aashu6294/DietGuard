import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import type { AllergenId } from '../types';
import {
  db,
  handleFirestoreError,
  isVerifiedGoogleUser,
  OperationType,
} from './firebase';

const LOCAL_PREFS_KEY = 'dietguard_allergen_prefs_v1';

const VALID_ALLERGEN_ORDER: readonly AllergenId[] = [
  'peanuts',
  'tree-nuts',
  'soy',
  'wheat-gluten',
  'sesame',
];
const VALID_ALLERGEN_SET = new Set<string>(VALID_ALLERGEN_ORDER);

export interface SavedAllergenPrefs {
  allergens: AllergenId[];
  dairyFree: boolean;
  customAllergens: string[];
}

export const EMPTY_ALLERGEN_PREFS: SavedAllergenPrefs = {
  allergens: [],
  dairyFree: false,
  customAllergens: [],
};

export function sanitizeAllergenPrefs(raw: unknown): SavedAllergenPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_ALLERGEN_PREFS };
  }
  const obj = raw as Record<string, unknown>;

  const allergenSet = new Set<AllergenId>();
  if (Array.isArray(obj.allergens)) {
    for (const item of obj.allergens) {
      if (typeof item === 'string' && VALID_ALLERGEN_SET.has(item)) {
        allergenSet.add(item as AllergenId);
      }
    }
  }
  const allergens = VALID_ALLERGEN_ORDER.filter((id) => allergenSet.has(id));

  const dairyFree = Boolean(obj.dairyFree);

  const customAllergens: string[] = [];
  const seenLower = new Set<string>();
  if (Array.isArray(obj.customAllergens)) {
    for (const entry of obj.customAllergens) {
      if (typeof entry !== 'string') continue;
      const cleaned = entry.replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (seenLower.has(lower)) continue;
      seenLower.add(lower);
      customAllergens.push(cleaned);
      if (customAllergens.length >= 10) break;
    }
  }

  return { allergens, dairyFree, customAllergens };
}

export function areAllergenPrefsEqual(
  a: SavedAllergenPrefs,
  b: SavedAllergenPrefs,
): boolean {
  if (a.dairyFree !== b.dairyFree) return false;
  if (a.allergens.length !== b.allergens.length) return false;
  if (a.customAllergens.length !== b.customAllergens.length) return false;
  for (let i = 0; i < a.allergens.length; i++) {
    if (a.allergens[i] !== b.allergens[i]) return false;
  }
  for (let i = 0; i < a.customAllergens.length; i++) {
    if (a.customAllergens[i] !== b.customAllergens[i]) return false;
  }
  return true;
}

export function loadLocalAllergenPrefs(): SavedAllergenPrefs {
  if (typeof window === 'undefined') return { ...EMPTY_ALLERGEN_PREFS };
  try {
    const raw = window.localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return { ...EMPTY_ALLERGEN_PREFS };
    return sanitizeAllergenPrefs(JSON.parse(raw));
  } catch {
    return { ...EMPTY_ALLERGEN_PREFS };
  }
}

export function saveLocalAllergenPrefs(prefs: SavedAllergenPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized = sanitizeAllergenPrefs(prefs);
    window.localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}

export function mergeAllergenPrefs(
  local: SavedAllergenPrefs,
  cloud: SavedAllergenPrefs,
): SavedAllergenPrefs {
  const safeLocal = sanitizeAllergenPrefs(local);
  const safeCloud = sanitizeAllergenPrefs(cloud);

  const mergedAllergenSet = new Set<AllergenId>([
    ...safeCloud.allergens,
    ...safeLocal.allergens,
  ]);
  const allergens = VALID_ALLERGEN_ORDER.filter((id) =>
    mergedAllergenSet.has(id),
  );

  const customAllergens: string[] = [];
  const seenLower = new Set<string>();
  for (const entry of [...safeCloud.customAllergens, ...safeLocal.customAllergens]) {
    const lower = entry.toLowerCase();
    if (seenLower.has(lower)) continue;
    seenLower.add(lower);
    customAllergens.push(entry);
    if (customAllergens.length >= 10) break;
  }

  return {
    allergens,
    dairyFree: safeCloud.dairyFree || safeLocal.dairyFree,
    customAllergens,
  };
}

export async function fetchCloudAllergenPrefs(
  user: User,
): Promise<SavedAllergenPrefs | null> {
  if (!isVerifiedGoogleUser(user)) return null;
  const docPath = `users/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const hasAnyPrefField =
      'allergens' in data ||
      'dairyFree' in data ||
      'customAllergens' in data;
    if (!hasAnyPrefField) return null;
    return sanitizeAllergenPrefs({
      allergens: data.allergens,
      dairyFree: data.dairyFree,
      customAllergens: data.customAllergens,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/permission|insufficient/i.test(msg)) {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch {
        // Non-blocking: fall back to local prefs cleanly
      }
    }
    return null;
  }
}
