# SCIM 2.0

Enter a SCIM v2 base URL, authentication method, Users/Groups resource paths and page size. Store credentials through the encrypted/vault control. Bearer, Basic and supported OAuth client-credentials connections retain their existing formats.

SCIM supports inventory, account lifecycle and direct group membership operations. Explicit operation overrides replace defaults, disabled operations remain disabled, and the inherited web-services runtime enforces destination confinement and write markers. Provider-specific differences should be implemented in a derived connector directory.

`protocol.ts` owns SCIM requests and normalization; `protocol-definition.ts` supplies the protocol strategy. `connector.ts`, `manifest.ts` and `registration.ts` provide the common runtime definition and validation/factory binding. Shared remote connection/protocol wire schemas remain in `../../remote-config.ts`.
