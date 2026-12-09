# Datadog

Select the Datadog site and create a dedicated service-account application key with the permissions required by the Datadog SCIM users/groups API. Save that key as the bearer credential. The adapter selects the documented `https://api.<site>/api/v2/scim` endpoint from a fixed site allowlist. SCIM requires an eligible plan and enabled provisioning; Datadog explicitly supports Entra/Okta, so validate this custom client's behavior against your tenant before automatic policies.

Implemented: paged SCIM users and managed teams, account create/update/enable/disable/delete and team member assign/remove. User/group detail and PATCH endpoints use SCIM v2. Group membership removals use the filtered member path documented by Datadog.

Use native SCIM fields such as `userName`, `name.formatted`, `emails` and supported `roles` attributes. This initial entitlement catalog contains managed teams, not Datadog's complete role/permission catalog. Role updates are explicit user-attribute mappings; provider defaults still apply when no matching role is supplied. Service-account keys should remain owned by an account outside the lifecycle scope they administer.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Datadog](https://docs.datadoghq.com/api/latest/scim/).
