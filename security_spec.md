# DesignUnicorn Security Specification

## 1. Data Invariants
1. Every document across `/projects`, `/designBibles`, and nested subcollections requires an authenticated user with `request.auth.token.email_verified == true`.
2. Every top-level record (`/projects/{projectId}`, `/designBibles/{bibleId}`) binds immutably to `ownerId == request.auth.uid`.
3. Every nested subcollection record (`/files`, `/audits`, `/findings`, `/improvements`, `/aiLogs`, `/rules`) verifies both `ownerId == request.auth.uid` and parent ownership via `get(...)` against `/projects/{projectId}` or `/designBibles/{bibleId}`.
4. Document IDs match `^[a-zA-Z0-9_\-]+$` with maximum length 128 characters.
5. `users/{userId}` stores personal preferences and email isolated strictly to `userId == request.auth.uid`.
6. All `createdAt` and `updatedAt` timestamps must match `request.time`.
7. All arrays (`assignedBibleIds`, `findingIds`, `contextFiles`) are strictly bounded in size.
8. Completed audit runs (`status == 'completed'`) are immutable historical records and cannot be rewritten.
9. Shadow/extra keys are rejected on every `create` via `keys().hasOnly(...)` and on every `update` via `diff().affectedKeys().hasOnly(...)`.
10. Every `allow list` enforces `resource.data.ownerId == request.auth.uid` directly in the rule.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Unauthenticated read of projects**: `{ auth: null, op: "list", path: "/projects" }` -> DENY
2. **Unverified email create**: `{ auth: { uid: "u1", email_verified: false }, op: "create", path: "/projects/p1" }` -> DENY
3. **Owner spoofing on create**: `{ auth: { uid: "u1", email_verified: true }, op: "create", path: "/projects/p1", data: { ownerId: "u2", ... } }` -> DENY
4. **Shadow field injection on create**: `{ op: "create", path: "/projects/p1", data: { ...valid, isAdmin: true } }` -> DENY
5. **Cross-user file read**: `{ auth: { uid: "u2", email_verified: true }, op: "get", path: "/projects/p1/files/f1" }` -> DENY
6. **ID poisoning (oversized/invalid ID)**: `{ op: "create", path: "/projects/" + "a".repeat(200) }` -> DENY
7. **Immutable ownerId modification**: `{ op: "update", path: "/projects/p1", data: { ownerId: "u2", updatedAt: serverTime } }` -> DENY
8. **Client timestamp forgery**: `{ op: "create", path: "/designBibles/b1", data: { ...valid, createdAt: "2020-01-01" } }` -> DENY
9. **Unbounded array injection**: `{ op: "create", path: "/projects/p1", data: { ...valid, assignedBibleIds: Array(50).fill("b1") } }` -> DENY
10. **Terminal audit mutation**: `{ op: "update", path: "/projects/p1/audits/a1", data: { summary: { passed: 999 } } }` -> DENY
11. **Value poisoning on finding status**: `{ op: "update", path: "/projects/p1/audits/a1/findings/f1", data: { verificationStatus: 12345 } }` -> DENY
12. **Blanket list query without owner constraint**: `{ auth: { uid: "u1", email_verified: true }, op: "list", path: "/designBibles", where: null }` -> DENY
