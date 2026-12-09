# Asana

Create a scoped service account with User provisioning (SCIM) permissions in an Asana Enterprise domain. Include the team scopes required for the groups you intend to govern. Store its token in the application credential. The endpoint is fixed to `https://app.asana.com/api/1.0/scim`.

Implemented: paginated domain-member and team aggregation, create, update, disable, delete/deprovision, and team membership assign/remove. Pagination follows `nextCursor` where returned and verifies the declared total. Guests are outside Asana SCIM Users. Existing SCIM Groups represent teams. Use `userName` (email) and `name.formatted` for creation/profile mappings; Asana does not support `name.givenName` or `name.familyName` in PATCH, so use its supported formatted-name field. Provider-supported licenses/roles may be explicitly mapped as SCIM attributes.

**Enable/reactivation is unavailable through Asana's documented SCIM API.** This definition omits `enable` from capabilities and rejects `active: true` in an Update request too, rather than accepting a write that cannot reactivate the person. Reactivate through Asana's administrator controls and aggregate afterward. Inviting the person again is not an equivalent automatic reactivation: Asana says the user must accept or sign in, and reactivation settings apply. Do not enable an automatic lifecycle policy requiring an unsupported action.

[Asana provisioning limitations](https://help.asana.com/s/article/scim-provisioning-for-asana) and [reactivation behavior](https://help.asana.com/s/article/managing-members-in-an-organization).

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Asana](https://developers.asana.com/docs/scim).
