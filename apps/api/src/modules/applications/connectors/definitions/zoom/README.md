# Zoom

Create and activate a Zoom Server-to-Server OAuth app with the account user/group read and write admin scopes required by the Users API. Enter its account ID and client ID and store its client secret. The adapter obtains a fresh bearer token for each execution from the fixed `https://zoom.us/oauth/token` endpoint using `account_credentials`. Tokens and secrets are never globally cached. The account needs the plan/features supporting the selected users/groups operations.

Implemented: cursor-paged active, inactive and pending account users; account groups and direct members; create/update/activate/deactivate/remove users and assign/remove group memberships. Map creation `email` and `type` (1 Basic, 2 Licensed) plus optional native fields such as `first_name` and `last_name`. Creation uses Zoom's `create` action and can send an invitation; pending invitations remain unknown status in inventory. Enable/Disable change status only; map profile fields under Update account.

**Delete disassociates the user from the Zoom account** (`action=disassociate`), which also works for pending invitations. It does not permanently erase the person's Zoom account or data. Meeting/recording ownership transfers are not performed by this definition. Groups are account user groups, not contact groups or meeting access lists. Zoom Government endpoints are outside this initial definition.

Account mapping targets support escaped schema paths such as `name/formatted`,
`name/givenName` or `profile/login` where the provider supports those attributes.
They are expanded into nested JSON at the adapter boundary. Whole JSON objects
remain supported; conflicting parent/child mappings fail before an external write.

Operations execute through the existing tenant-scoped durable aggregation/provisioning jobs. Aggregation commits a complete validated snapshot or fails; it never persists an incomplete page as an empty directory. The existing limits remain: 20,000 accounts/groups, 100,000 memberships, 1 MiB per HTTP response and 100 MiB per run. Direct memberships are separate from intended assignments and accepted writes. A successful request is not observed access evidence; use read-back or the next aggregation.

All setup fields remain non-secret. Save the credential through Identitybox's encrypted application credential control or an approved vault alias. Rotate credentials only within the same provider directory/account. Customer scripts never receive tokens or key files. Unsupported provider operations fail explicitly; writes are not replayed automatically after uncertain creates. All profiles govern the standard `user` account and `group` entitlement types.

`manifest.ts` supplies browser-safe setup/capability metadata; `registration.ts` binds validation and construction to the trusted registry; `connector.ts` owns provider behavior. No executable code is loaded from tenant configuration.

Provider reference: [Zoom](https://developers.zoom.us/docs/api/users/).
