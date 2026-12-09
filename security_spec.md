# DietGuard Firestore Security Specification

## 1. Data Invariants & Relationship Mapping
- **Shared Menu Cache (`/restaurantMenus/{menuId}`):** Non-PII catalog of ingredient-tagged restaurant menus keyed by deterministic `menuId` (`^[a-zA-Z0-9_\-]+$`, max 128 chars). Single-document `get` allowed; `list` strictly forbidden (`allow list: if false`). Signed-in sessions (including silent Firebase Anonymous sessions) may create, refresh expired menus, or update/delete their own entries, with strict 30-day TTL cap (`2592000000` ms) and bounded 1..40 dishes array.
- **Verified User Profiles (`/users/{userId}`):** Contains user PII (`email`, `displayName`). Strictly isolated: `get` allowed ONLY for `isVerifiedOwner(userId)` or `isAdmin()` (verified `aasutoshmehta6294@gmail.com`). `list` allowed ONLY for `isAdmin()`. Users may only create/update their own document with `uid == request.auth.uid`, `email == request.auth.token.email`, `savedCount` bounded `0..100`, optional `savedDishCount` bounded `0..200`, immutable `uid` & `createdAt`, and server-enforced `request.time` timestamps. No self-assigned role fields allowed.
- **Private Saved Restaurants (`/users/{userId}/savedRestaurants/{savedId}`):** Strictly private per-user subcollection. `get` allowed for `isVerifiedOwner(userId)` or `isAdmin()`. `list` allowed for `isAdmin()` OR (`isVerifiedOwner(userId) && resource.data.ownerId == request.auth.uid`). `create`, `update`, and `delete` strictly restricted to `isVerifiedOwner(userId)` with immutable `ownerId`/`savedAt` and `savedAt == request.time` on create.
- **Private Saved Dishes (`/users/{userId}/savedDishes/{savedDishId}`):** Strictly private per-user subcollection for bookmarked favorite dishes and tweaks. `get` allowed for `isVerifiedOwner(userId)` or `isAdmin()`. `list` allowed for `isAdmin()` OR (`isVerifiedOwner(userId) && resource.data.ownerId == request.auth.uid`). `create`, `update`, and `delete` strictly restricted to `isVerifiedOwner(userId)` with `safetyStatus in ['safe', 'modifiable']`, immutable `ownerId`/`savedAt`, and `savedAt == request.time` on create.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Menu Create:** Client with `request.auth == null` attempts `create` on `/restaurantMenus/v2-rm-olive-garden-edison`.
2. **Identity Spoofing on User Profile or Saved Dish:** User A attempts `create` on `/users/userA` with `email: "spoof@evil.com"` or on `/users/userA/savedDishes/sd-1` with `ownerId: "userB"`.
3. **Shadow / Ghost Field / Privilege Escalation Injection:** User attempts `create` or `update` on `/users/userA` or `savedDishes` with extra field `role: "admin"` or `isAdmin: true`.
4. **Email Spoofing Admin Bypass:** Unverified user (`email_verified: false`) with email `aasutoshmehta6294@gmail.com` attempts `list` on `/users` or `/users/userA/savedDishes`.
5. **Cross-User PII Read (`get`/`list`):** Non-admin verified user B attempts `get` on `/users/userA` or `list` on `/users`.
6. **Client-Forged Timestamp:** User sets `createdAt`, `lastSeenAt`, `updatedAt`, or `savedAt` to a client timestamp instead of `request.time`.
7. **TTL Overflow (ToS Violation):** User sets `expiresAtMs` to 45 days in the future (`> 30 days`).
8. **Invalid Enum / Value Poisoning on Saved Dish:** User writes `safetyStatus: "unknown"` or `modificationNote` with 1000 chars on `/users/userA/savedDishes/sd-1`.
9. **Cross-User Saved List Read (`get`/`list`):** Non-admin verified user B attempts `get` or `list` on `/users/userA/savedRestaurants` or `/users/userA/savedDishes`.
10. **Anonymous Profile or Saved Dish Write:** Anonymous Firebase session attempts `create` on `/users/{anonUid}` or `/users/{anonUid}/savedDishes/sd-test`.
11. **Immutable Field Mutation:** Owner attempts `update` changing `uid`/`createdAt` on `/users/userA`, or `ownerId`/`savedAt` on saved restaurant/dish.
12. **Value Poisoning on Profile Update:** Owner attempts `update` setting `savedCount: 999999` or `savedDishCount: -5` or `displayName` to a 500-char string.
