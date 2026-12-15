# Security Specification — FPL EDGE Production Firestore Rules

## 1. Data Invariants
1. Every document in `/users/{userId}` can ONLY be read, created, updated, or deleted by the authenticated verified owner where `request.auth.uid == userId`. Collection listing on `/users` is explicitly denied (`allow list: if false`) to prevent PII enumeration.
2. Every document in `/users/{userId}/accounts/{accountId}` can ONLY exist under an existing or verified owner `/users/{userId}`, with `ownerId == request.auth.uid == userId` and `id == accountId`.
3. `createdAt` and `uid`/`ownerId` are strictly immutable after creation (`incoming().uid == existing().uid`, `incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`).
4. Timestamps (`createdAt` on create, `updatedAt` on create/update) must strictly equal `request.time`.
5. All IDs (`userId`, `accountId`, `uid`, `ownerId`, `activeAccountId`) must match `^[a-zA-Z0-9_-]+$` and be `<= 128` characters.
6. Strict key allowlists (`hasAll` + `hasOnly` on create; `affectedKeys().hasOnly(...)` on updates) reject shadow fields or privilege escalation attributes (`role`, `isAdmin`, etc.).
7. Bounded arrays (`starterIds.size() == 11`, `benchIds.size() == 4`, `modelXiIds.size() == 11`, `watchlist.size() <= 60`, `compareIds.size() <= 4`) prevent resource exhaustion attacks.
8. Every document in `/users/{userId}/humanPicks/{pickId}` can ONLY be accessed/written by the verified owner (`ownerId == request.auth.uid == userId`), requires `exists(/users/{userId})`, enforces `gw in [1..38]` and immutable `gw`, and rejects oversized `notes > 300`.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read** of `/users/userA`.
2. **Cross-user read** of `/users/userB/accounts/acc1` while signed in as `userA`.
3. **Unverified email write** (`email_verified == false`) attempting to create `/users/userA`.
4. **UID Spoofing** on create `/users/userA` with `uid: "userB"`.
5. **Shadow field injection** on create `/users/userA` adding `isAdmin: true`.
6. **Collection enumeration** (`list /users`) by a signed-in non-owner user.
7. **ID Poisoning** creating `/users/userA/accounts/` with a 200-char or `../` invalid ID.
8. **Client timestamp forgery** creating `/users/userA` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
9. **Immutable field tampering** updating `/users/userA` attempting to change `createdAt` or `uid`.
10. **Owner transfer tampering** updating `/users/userA/accounts/acc1` attempting to modify `ownerId` or `id`.
11. **Oversized array DoW** updating `/users/userA/accounts/acc1` with `watchlist` length > 60 or `starterIds` length != 11.
12. **Type/Enum poisoning** updating `/users/userA/accounts/acc1` with `formation: "9-9-9"` or `rankMode: "godmode"`.
