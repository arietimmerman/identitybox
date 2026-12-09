# Microsoft Entra ID

Register an application in Microsoft Entra ID, grant the Graph application permissions required for the selected collections and operations, and obtain tenant admin consent. Enter the directory ID and client ID, then save the client secret through the encrypted/vault credential control. Graph destinations remain fixed and tokens are directory-specific.

The connector retains user/group inventory, direct memberships, lifecycle writes, safe account lookup and membership verification. Additional object-type collections retain their current behavior. Configured properties, custom/disabled HTTP operations and the existing JSON format remain valid.

`configuration.ts` owns the configuration shape and validator, `protocol.ts` implements Graph behavior, and `protocol-definition.ts` adapts that behavior for the shared web-services runtime. `manifest.ts`, `registration.ts` and `connector.ts` provide the common connector definition and factory.

For secretless authentication, select Workload identity federation (Identitybox). The Scaleway
release automatically provisions its persistent signing key, configures API and worker, and
publishes discovery/JWKS. The editor displays issuer, tenant-bound subject and audience for
an Entra administrator to configure trust. No token file or deployment alias is required.
External workload issuers remain available through deployment-bound aliases, and encrypted
local secrets and external secret providers remain supported. See
[deployment and federation setup](../../../../../../../../docs/external-credentials.md#entra-workload-identity-federation).

Authentication, workload alias resolution, federation metadata/operations, configuration conversion,
protocol validation and safe provider diagnostics are implemented in this definition folder.
The inherited web-services runtime invokes its trusted protocol hooks after common destination
validation. The shared issuer handles signing and key publication; this definition owns Entra
claims. Canonical setup operations are registered through the connector registration and remain
available through both HTTP and MCP. See [connector boundaries](../../../../../../../../docs/connector-architecture.md#provider-owned-authentication-and-setup).
