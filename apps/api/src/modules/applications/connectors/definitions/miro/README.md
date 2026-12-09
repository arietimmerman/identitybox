# Miro

Enable SAML SSO and SCIM in Miro Enterprise and copy its SCIM bearer token. Store the token in the credential control. The endpoint is fixed to `https://miro.com/api/v1/scim`.

Implemented: paged organization users/user groups, create/update/enable/disable/delete, and group member assign/remove. Miro's current SCIM Groups are **user groups**, not a 1:1 team mapping. Membership changes do not mean access was removed from every team or board. In particular, assigning a user group can reactivate/recreate a user and allocate a license according to Miro's rules.

Map `userName` (email) and supported SCIM profile attributes; configure the supported `userType`/license values deliberately. The adapter uses explicit PATCH paths, including a `members` value list for removals, and reads group details for complete membership evidence. DELETE sends Miro's direct user-deletion operation; its effects on board ownership/organization membership are provider-defined.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Miro](https://developers.miro.com/docs/scim).
