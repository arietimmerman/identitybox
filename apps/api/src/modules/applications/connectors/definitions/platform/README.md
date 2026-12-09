# Identitybox platform

This built-in tenant-scoped connector governs Identitybox login accounts and platform permissions. It is created and managed by the application, so it is excluded from the new-application selector. It requires an injected tenant database transaction context and no external credential.

Tenant/actor context, login authority, workgroup membership and observed platform memberships retain their existing behavior. Business roles alone do not grant platform sign-in authority. Configuration remains the empty object.

`connector.ts` owns database-backed inventory and writes. `manifest.ts` supplies browser-safe metadata; `registration.ts` validates the empty configuration and constructs the same connector through the common registry.
