# Notion

Generate a SCIM token for the Enterprise workspace from the organization controls. Configure Notion's SAML/domain prerequisites separately; this connector manages the directory, not sign-in. The API base is fixed to `https://api.notion.com/scim/v2`; the credential determines workspace scope.

Implemented: paged member/group aggregation; create, profile update, enable, disable, delete (remove workspace membership), and group assign/remove. Guests are outside Notion's SCIM scope. Verified email-domain ownership is needed for applicable name/email profile updates. DELETE removes workspace membership, not the person's global Notion account. The token owner's administrative account cannot be removed through this connector if Notion protects it.

Map creation attributes such as `userName` (email) and `name.formatted`; update SCIM profile attributes by their native names. Group entitlements are existing workspace SCIM groups. Schema sampling fetches only the first user page. Group details provide membership evidence; account lookup uses Notion's supported `email` filter.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Notion](https://www.notion.com/help/provision-users-and-groups-with-scim).
