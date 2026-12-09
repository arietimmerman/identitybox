# Figma

Generate an organization's SCIM API token and find its tenant ID in the admin authentication settings. Enter that tenant ID and save the SCIM token. The connector derives `https://www.figma.com/scim/v2/<tenantId>`. The organization must have a plan supporting SCIM. Figma for Government uses a different endpoint and is outside this initial definition.

Implemented: paged SCIM user/group aggregation, account create/update/enable/disable/delete, and assignment/removal of members in existing SCIM groups. Inventory is Figma's SCIM-managed directory. Figma documents that reading Users binds accounts to its SCIM table. SCIM groups can be linked to workspaces or billing groups, so adding members can allocate access/seats. Group-list responses must contain membership evidence; the connector does not invent an unsupported GET-group-by-ID request.

Use `userName` (email), `name.formatted`/other supported Figma attributes for account mapping. Tenant ID is immutable; create a separate application for another organization. This does not import file-level access, project ACLs or arbitrary teams as entitlements.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Figma](https://developers.figma.com/docs/rest-api/scim-endpoints/).
