# DietGuard Firestore Security Specification

## 1. Data Invariants & Relationship Mapping
- **Master Source of Truth:** `/restaurantMenus/{menuId}` is a top-level shared public-read catalog of non-PII, ingredient-tagged restaurant menus keyed by deterministic `menuId` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
- **No PII Stored:** No user emails, phone numbers, home addresses, or user profile documents are stored in `/restaurantMenus/{menuId}`.
- **No Blanket List / Scraping:** `allow list: if false;` prevents collection dumping. Clients perform single-document `get` lookups by deterministic `menuId`.
- **Verified Contributor Writes:** Only authenticated users with `request.auth.token.email_verified == true` may create, update, or delete menu cache documents.
- **Temporal Integrity & 21-Day TTL Cap:** `createdAt` and `updatedAt` must strictly equal `request.time`. `expiresAtMs` must be an integer bounded to at most 21 days (`1814400000` ms) from `request.time.toMillis()`.
- **Immutability:** `createdBy` and `createdAt` are strictly immutable on update.
- **Bounded Updates:** Updates are only allowed by the original creator OR by any verified user refreshing an expired menu (`existing().expiresAtMs <= request.time.toMillis()`), with `affectedKeys().hasOnly(...)` strictly enforced.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Create:** Anonymous client attempts `create` on `/restaurantMenus/olive-garden-edison`.
2. **Unverified Email Create:** Authenticated user with `email_verified: false` attempts `create`.
3. **Identity Spoofing on Create:** Verified user A attempts `create` with `createdBy: "user-B"` or `updatedBy: "user-B"`.
4. **Shadow / Ghost Field Injection:** Verified user attempts `create` with extra field `isOfficial: true` or `adminOverride: true`.
5. **Path ID Poisoning:** Client attempts `get` or `create` with a 200-char or invalid-character `menuId` (e.g., `bad id!@#`).
6. **Collection Scraping (`list`):** Any client attempts `list` (`getDocs(collection(db, 'restaurantMenus'))`).
7. **Client-Forged Timestamp:** Verified user sets `createdAt` or `updatedAt` to a past/future client timestamp instead of `request.time`.
8. **TTL Overflow (ToS Violation):** Verified user sets `expiresAtMs` to 90 days in the future (`> 21 days`).
9. **Unbounded Array / Empty Dishes:** Verified user writes `dishes: []` or `dishes` with 30 items or non-map first element `dishes: ["hacked"]`.
10. **Immutable Field Mutation:** Verified user attempts `update` changing `createdBy` or `createdAt`.
11. **Premature Overwrite by Non-Owner:** Verified user B attempts `update` on a fresh (non-expired) menu created by user A.
12. **Value Poisoning on Update:** Verified user A attempts `update` with `restaurantName` as a 500-char string or non-string boolean.
