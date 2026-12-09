# Okta

Enter the Okta organization origin. API-token mode accepts a raw SSWS token from a dedicated administrator. Scoped OAuth mode uses an authorized API service app: enter its client ID and store JSON `{"privateKey":"PKCS#8 PEM with escaped newlines","keyId":"registered-key-id"}`. Register the corresponding public key and grant `okta.users.manage` and `okta.groups.manage` plus the appropriate administrator resource permissions. The adapter signs a five-minute assertion using JOSE, targets the organization's fixed `/oauth2/v1/token`, and obtains a token per execution.

Implemented: cursor-paged users (including a separate deprovisioned-user query), groups and direct members; create/profile update; suspend/unsuspend/activate/reactivate as appropriate to current state; permanent delete after deactivation; group member assign/remove. Non-Okta-managed APP_GROUP memberships are observable but fail explicitly on changes because their source application owns them. Disable suspends an active user without removing their assignments. Activation may require the user's response to Okta's activation email. Unhandled recovery/locked states require administrator intervention.

Creation mappings should populate `profile/login`, `profile/email`, `profile/firstName` and `profile/lastName`; optional credentials follow Okta's API shape. Safe creation lookup reads the nested `profile/login` mapping (the root `login` alias is also accepted). The adapter uses POST partial profile updates. Credential metadata is excluded from imported account attributes. Deletion waits for deprovisioning to be observed before sending DELETE; a still-pending deactivation fails retryably rather than reporting deletion prematurely.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Okta](https://developer.okta.com/docs/reference/core-okta-api/).
