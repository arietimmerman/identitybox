# GitLab

Enter the HTTPS instance URL (without `/api/v4`), an instance-administrator API token with `api` permissions, and the desired group access level. This full-lifecycle definition targets administrator-capable GitLab Self-Managed/Dedicated instances. Every execution checks `/api/v4/user` and rejects a token without `is_admin: true` before lifecycle writes or inventory are attempted. It does not advertise full lifecycle using a GitLab.com group SCIM token.

Implemented through REST: complete paged instance users/groups and direct group memberships; create/update/block/unblock/delete; deactivated/banned users use the corresponding activate/unban operations; direct group membership assign/remove. Inherited group access is outside the direct-membership snapshot. Existing membership at a higher access level is preserved; assignment upgrades a lower direct level to the configured minimum. Removal deletes only the direct member edge. Inventory records direct group participation; provisioning read-back additionally checks that the configured minimum access level is met.

Creation mappings require native `username`, `email`, and `name`. Supply a password explicitly or let the adapter request GitLab's password-reset workflow. Account disable blocks sign-in while preserving memberships. Update uses the documented administrator user fields and does not permit administrator promotion through an arbitrary `admin` attribute. User deletion can complete asynchronously; accepted requests remain distinct from observed deletion.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [GitLab](https://docs.gitlab.com/api/users/).
