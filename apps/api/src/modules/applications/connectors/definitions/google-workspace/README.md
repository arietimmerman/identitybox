# Google Workspace

Enable the Admin SDK Directory API and authorize a service account for directory administration. Enter the actual Google customer ID (`C...`, not `my_customer`), and optionally the administrator email to impersonate when using domain-wide delegation. Grant these OAuth scopes through the relevant administrator controls:

- `https://www.googleapis.com/auth/admin.directory.user`
- `https://www.googleapis.com/auth/admin.directory.group`
- `https://www.googleapis.com/auth/admin.directory.group.member`

Paste the service-account JSON key into the multiline encrypted credential field, or store the same JSON in a vault alias. The adapter signs an RS256 assertion with JOSE, ignores any uploaded `token_uri`, and exchanges it only at `https://oauth2.googleapis.com/token`. The delegated administrator requires appropriate Workspace administrator rights. Without delegation, authorize the service account's administrator role directly. Before any operation, a bounded user query verifies access to the pinned customer.

Implemented: paged customer users/groups and direct USER group members; create/update/suspend/unsuspend/unarchive/delete users and add/remove group memberships. Group membership uses Directory API member resources, not effective/nested group expansion. Creation requires `primaryEmail`, `name.givenName`, `name.familyName`, and a password. Use `changePasswordAtNextLogin` as appropriate. Enable clears `suspended` and `archived`; archiving/license constraints remain Google's responsibility. Password/hash fields are not imported. Group roles default to MEMBER on assignment; existing membership is retained. Deleting a user does not transfer owned files or other assets through this connector.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Google Workspace](https://developers.google.com/workspace/admin/directory/reference/rest).
