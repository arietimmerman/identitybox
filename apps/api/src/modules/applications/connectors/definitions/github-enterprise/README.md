# GitHub Enterprise Managed Users

Use GitHub Enterprise Cloud on GitHub.com with Enterprise Managed Users, authentication configured, and open SCIM provisioning enabled. Enter the enterprise slug and store the setup user's token with `scim:enterprise` scope (or a supported enterprise-SCIM app token). The endpoint is fixed to `https://api.github.com/scim/v2/enterprises/<slug>` with API version `2026-03-10`. GHE.com dedicated subdomains are outside this initial definition.

Implemented: paged enterprise SCIM users/groups, create/update/enable/disable/delete, and group membership assign/remove. Map `userName`, `externalId`, `name` and other required GitHub SCIM attributes; provide your IdP's stable external ID during creation. SCIM groups must already exist and be linked to GitHub teams as required for target access. The catalog is not a full inventory of repositories, permissions, teams, organizations or invitations.

Disable sends `active: false` for reversible suspension. Enable sends `active: true`. **DELETE permanently suspends and anonymizes the managed user**, following GitHub's irreversible SCIM deletion semantics. Automatic deletion policies must reflect that effect. Subsequent group reads, rather than a write response, establish membership evidence.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [GitHub Enterprise Managed Users](https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/provisioning-user-accounts-with-scim/provisioning-users-and-groups-with-scim-using-the-rest-api).
