# UPC FLOW — Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants
1. **Verified Authentication Gate**: All read and write operations require a signed-in Google account with `request.auth.token.email_verified == true`.
2. **RBAC Master Source of Truth**: Administrator status (`isAdmin()`) is strictly verified via `/admins/$(request.auth.uid)` or the bootstrapped owner email (`lahirurodrigo.ds@gmail.com`). Standard catalog membership (`isAuthorizedMember()`) requires an `Active` record in `/users_permissions/{emailSlug}` or `isAdmin()`.
3. **PII Isolation (`users_permissions`)**: Non-admin users may only `get` their own permission record (`resource.data.googleEmail == request.auth.token.email`). Listing `/users_permissions` is strictly restricted to `isAdmin()` with workspace scoping (`resource.data.workspaceId == 'enterprise_core'`).
4. **Sheet Configuration Protection (`sheet_configs`)**: Only `isAdmin()` can create, update, or delete `/sheet_configs/{configId}`.
5. **UPC Pool Protection (`upc_pool`)**: Raw creation and deletion of `/upc_pool/{upcId}` are strictly restricted to `isAdmin()`. Standard members may only claim an `Available` barcode by transitioning `status` from `'Available'` to `'Assigned'` with `claimedByUid == request.auth.uid` and `updatedAt == request.time`.
6. **Immutable Audit Trail (`audit_logs`)**: Audit logs can only be created with `userUid == request.auth.uid` and `createdAt == request.time`, and can never be updated or deleted by standard users.

## 2. The "Dirty Dozen" Payloads
1. **Shadow Field Injection on `users_permissions`**: Injecting `{ ..., isSuperAdmin: true }` — rejected by `hasOnly()`.
2. **Privilege Escalation on `users_permissions`**: Non-admin attempting to update `role: 'Admin'` — rejected by `isAdmin()` gate.
3. **Unverified Email Spoofing**: Admin email with `email_verified: false` — rejected by `isVerifiedUser()`.
4. **PII Lateral Read on `users_permissions`**: Catalog Member attempting to `get` another user's `users_permissions` doc — rejected by `isAdmin() || resource.data.googleEmail == request.auth.token.email`.
5. **Unauthorized `sheet_configs` Mutation**: Catalog Member attempting to overwrite `spreadsheetId` — rejected by `isAdmin()`.
6. **ID Poisoning Attack**: 1.5KB string injected as `{listingId}` — rejected by `isValidId()`.
7. **Value Poisoning on `listings`**: Updating `listingName` with a 5,000-character string or boolean — rejected by `isValidMarketplaceListing(incoming())`.
8. **Identity Spoofing on `listings`**: Creating a listing with `assignedByUid` set to another user's UID — rejected by `data.assignedByUid == request.auth.uid`.
9. **Timestamp Forgery**: Creating a listing with a past or future client `createdAt` — rejected by `incoming().createdAt == request.time`.
10. **Immutable Field Mutation**: Updating `createdAt` or `upcCode` on an existing `listings` record — rejected by `incoming().createdAt == existing().createdAt && incoming().upcCode == existing().upcCode`.
11. **Double Claim on `upc_pool`**: Catalog Member attempting to claim a UPC whose `existing().status == 'Assigned'` — rejected by `existing().status == 'Available'` terminal state lock.
12. **Audit Log Tampering**: Attempting to `update` or `delete` a document in `/audit_logs/{logId}` — rejected by `allow update, delete: if false;`.
