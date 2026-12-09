# Connector inheritance

See [identity and account type governance](identity-type-governance.md) for typed source policies, ownership, compatibility and named API connections.

Connectors use concrete TypeScript inheritance:

```text
BasicConnector (abstract)
├── CsvConnector
├── PlatformConnector
├── LdapConnector
└── WebServicesConnector
    ├── HttpSourceConnector (abstract)
    │   ├── WorkdayConnector
    │   ├── SuccessFactorsConnector
    │   ├── BambooHrConnector
    │   └── AzureDevOpsConnector
    ├── ScimConnector
    │   └── PresetScimConnector (abstract)
    │       ├── AwsIdentityCenterConnector
    │       ├── AtlassianConnector
    │       └── SlackConnector
    └── EntraConnector
```

`BasicConnector` defines aggregation, provisioning, capability checks, credential
requirements and stable source identity. It exposes optional account lookup and
membership verification capabilities. Normalized inventory types and shared safety
limits live independently of CSV in `connector.types.ts` and `connector.policy.ts`.

`WebServicesConnector` implements the public execution methods, configuration
validation, operation overrides, destination checks, credential requirements and
normalized write results. It uses the existing isolated runner for configured
request/response scripts. Scripts never receive connection credentials or OAuth
token responses. Transport injection is available for deterministic tests.

`ScimConnector` and `EntraConnector` inherit those execution methods unchanged.
They convert their existing configuration into a web-services configuration with
a versioned protocol preset. The generic connector can use exactly the same preset;
there is no separate specialized runtime. The protocol registry supplies trusted
strategies for SCIM payloads/pagination and Graph collections, throttling,
membership reads and account lookup. Protocol functions do not persist domain data
or own job dispatch; every request made through the connector classes uses the
inherited transport boundary.

## Connection configuration

Existing `csv`, `scim`, `entra` and `webservices` configurations remain valid. Apply
the application-object-types migration before running the updated API or workers.
No connector type conversion is required. New generic connections
can select a preset in Application settings → Connection → Protocol preset. SCIM
and Entra remain available as dedicated choices. All remote types use the same
Connection, Resources and Operations components, including the same searchable operations list and focused HTTP request/response editor. The native configuration formats accept
an optional `operations` map with the same replacement/disable rules as generic
web services. Omission preserves the protocol default.

A generic SCIM connection can be represented as:

```json
{
  "baseUrl": "https://service.example.com/scim/v2",
  "auth": "bearer",
  "protocol": {
    "type": "scim",
    "version": 1,
    "usersPath": "Users",
    "groupsPath": "Groups",
    "pageSize": 100,
    "aggregateGroups": true
  },
  "operations": {}
}
```

`scimWebServices()` and `entraWebServices()` produce these resolved configurations
from the dedicated connector settings. An Entra preset requires the fixed Graph
v1.0 base URL, a directory-specific Microsoft token endpoint, client ID and Graph
scope. Its protocol settings contain additional user/group properties. Generic web
services and SCIM also support OAuth client credentials against separately validated
public HTTPS token endpoints. OAuth credentials use the existing encrypted
application secret store. Generic/SCIM executions acquire one token for their pages;
credentials and tokens are never cached globally or shared between tenants.

An omitted operation inherits the protocol operation. An explicit operation replaces
it completely; `{ "enabled": false, "method": "POST", "path": "Users" }` disables it.
The remaining method/path fields retain the existing operation schema, but a disabled
operation sends no request. Removing an override restores the protocol default.
Without a protocol preset, omitted operations are unsupported. Presets and
definitions currently support version 1; unknown versions fail validation rather
than silently using different behavior.

The editor lists aggregation and write operations by account/entitlement type, with a settings pane for the selected operation. `ConnectorOperationEditor.vue` owns selection and type routing; `ConnectorOperationSettings.vue` owns the shared HTTP settings. Default `user`/`group` aggregation overrides are stored under each object type’s `operations.aggregate`; global `operations.aggregate` retains its combined-import behavior. Type-only custom connections do not need a combined request. The runtime combines collection snapshots with typed-ID and membership validation, applies bounded limits, and samples only account collections for schema detection. Applying a
preset initializes its defaults; replacing operation settings requires confirmation.
Preset selection is fixed after creation. API destinations and OAuth token
destinations cannot change on an existing connection, protecting external-ID scope;
client IDs and credentials can be rotated.

### CSV imports with API write-back

CSV can optionally include a `provisioning` property containing a complete
web-services connection, including an optional SCIM or Entra preset. Enable
**API write-back for account changes** in its connection settings. It uses the
same connection and operation editor as the remote connectors. The existing
application credential store supplies its credential; CSV files remain the sole
input to `CsvConnector.aggregate()`.

Create, update, enable, disable and delete delegate to the configured web-services
connector. Lookup and membership verification capabilities are delegated too.
An existing write-back destination cannot be changed or removed; disable operations
to stop writes while retaining the destination. An import-only CSV connection
cannot enable automatic provisioning and never simulates successful account
changes in local inventory. Existing policies on import-only CSV connections must
be disabled or supplied with a write-back connection before further provisioning.

The provisioning policy editor uses a left-hand action list and a shared
attribute-mapping component in the settings panel, showing one action at a time. Policies are scoped by account type; lifecycle scopes are stored independently. It displays configured
operation availability. Enabled policies validate both explicit lifecycle actions
and implicit defaults, including account creation when an update has no account.

## Domain integration and write safety

`connectors.registry.ts` is the explicit trusted registry and factory. Application
aggregation uses it directly; remote provisioning uses it through `provisionRemote`.
Account provisioning and access fulfillment consult capabilities, including on a
generic connection with an Entra preset. Account-creation lookup attributes belong
to the protocol strategy rather than the provisioning service.

Account creation records its send marker immediately before the remote write.
Uncertain creates require reconciliation before another creation attempt. The Entra
strategy retains its lookup check and membership read-back. An accepted write does
not itself become observed membership evidence. Existing tenant transactions, audit
attribution, encrypted secrets and durable PostgreSQL jobs remain responsible for
domain persistence and execution history.

Existing aggregation limits and complete-snapshot commit behavior are retained.
This change does not introduce streaming staging tables, delta aggregation, arbitrary
tenant-loaded modules, or a general workflow language. Definitions are registered
in code; there is no persisted catalog of customer-defined inheritance chains.

## Extending the hierarchy

For a vendor using SCIM unchanged, subclass `ScimConnector` and supply defaults in
the constructor. For a new HTTP protocol, implement `WebProtocol`, register its
factory in `web-protocols.registry.ts`, add its validated configuration and editor
fields, and subclass `WebServicesConnector` with a constructor that supplies those
settings. Keep orchestration and transport policy in the inherited runtime.

Add the connector's manifest and validated factory registration to the catalog and
trusted registry; select a shared editor through its manifest. Parent metadata pins the inherited definition
version; maintain the existing version's behavior when adding a later version.
Tenant configuration cannot import modules or replace transport/security policy.

Tests in `connector-hierarchy.test.ts` compare generic and specialized executions
using identical fake services, including all provisioning operations. Extend these
contracts for each new protocol: pagination completeness, destination confinement,
disabled operations, request encoding, credential isolation and write markers.
`connector-lifecycle.test.ts` additionally covers CSV write-back, native overrides,
configuration round trips and policy validation. `npm test -w @identitybox/web`
runs the shared Vue components with a test renderer and exercises all five account
actions, credential-field updates and resetting overrides. These component tests
do not substitute for browser layout or live-provider validation.
Live provider and database checks require their respective configured environments.

## Multiple account and entitlement types

Application settings → **Object types** defines named account and entitlement
classes. Choose a category and type tab; the plus control at the upper right adds
a type. Attributes manages that type's schema, Settings holds its configuration,
and Collection and operations holds connector behavior. See [application schemas](application-account-schemas.md). Entra offers
inventory presets for service principals, activated directory roles and
Microsoft 365 licenses. CSV lets each entitlement type select a membership column
and separator; an optional account-type column selects the account type per row.
Inventory and the Accounts page filter types on the server before pagination.

Configuration lives under `connectorConfig.objectTypes`:

```json
{
  "accounts": [
    { "key": "user", "label": "User accounts", "correlate": true },
    {
      "key": "service_principal",
      "label": "Service principals",
      "accountKind": "service",
      "correlate": false,
      "collection": "entra-service-principals"
    }
  ],
  "entitlements": [
    { "key": "group", "label": "Groups" },
    {
      "key": "directory_role",
      "label": "Directory roles",
      "collection": "entra-directory-roles"
    },
    { "key": "license", "label": "Licenses", "collection": "entra-licenses" }
  ]
}
```

Omission retains the `user`/`group` defaults. These two stable keys remain present;
their display names may change. Additional keys use lowercase letters, numbers,
underscores or hyphens (maximum 64 characters). There are at most 50 types per
category. A type with existing inventory cannot be removed or renamed to another
key. Labels and configuration remain editable. Account purpose (`accountKind`:
personal, service, shared) is separate from the account's source object type.

Source accounts carry `accountType` (default `user`); authorizations use `kind`
as their entitlement-type key. Memberships carry `{account, accountType,
authorization, entitlementType}` with defaults `user` and `group`. External IDs
are unique **within** an application and type, so a role and group, or a user and
service account, may share an external ID. Persistence, membership replacement,
retirement and correlation all use this composite identity. Reimports preserve
local IDs, identity links, ownership and other entitlement governance fields.

Each additional remote type may configure `operations.aggregate`, using the
existing WebOperation editor and isolated request/response scripts. Its response
has the ordinary `{accounts, authorizations, memberships, next?}` format. Missing
account types or entitlement kinds are filled from the collection's type. A
membership's opposite endpoint must specify its type if it is not a default.
Collections merge before reference validation, so cross-collection memberships
are supported. All pages and configured collections must succeed before anything
is persisted. Existing per-snapshot record limits still apply to the combined
inventory; this feature does not introduce incremental or delta aggregation.

Account types configure create/update/enable/disable/delete; entitlement types
configure assign/unassign. Scripts receive `accountType` and `entitlementType`
alongside the existing operation context. Explicit generic HTTP operations are fallbacks for every compatible type; per-type operations override them, including disabled overrides. Built-in protocol writes still apply only to user/group. Roles and entitlements determine the required account type, falling back to the application default (`user` initially). Each account type has its own provisioning policy and mappings. Additional
account types default to no automatic correlation; opt them in explicitly. Manual
linking remains available. Authoritative identity sources consume only `user`
accounts, keeping service principals from being imported as people.

Native Entra collections read `/servicePrincipals`, `/directoryRoles` and
`/subscribedSkus`. License entitlement IDs are `skuId`, matching users'
`assignedLicenses`. Directory roles include activated roles and direct membership;
PIM eligibility, nested role expansion and app-role assignments are outside these
presets. Service-principal group edges come from each principal's `memberOf`,
because the Graph v1.0 group-members endpoint omits service principals. Read
permissions for each selected collection are required; failures abort the whole
snapshot. Built-in collections require the default Entra import. Configure custom
write operations separately, and use subsequent aggregation as membership evidence
for extra types. Successful writes alone are not verification.

Provider contracts: [service principals](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-list),
[directory role members](https://learn.microsoft.com/en-us/graph/api/directoryrole-list-members),
[license SKUs](https://learn.microsoft.com/en-us/graph/api/subscribedsku-list),
[assigned licenses](https://learn.microsoft.com/en-us/graph/api/resources/assignedlicense),
and the [group-members known issue](https://learn.microsoft.com/en-us/graph/known-issues).

## Built-in connector definitions

Initialize the fresh-install baseline before starting the API and worker.
Application type now includes **Workday**, **SAP SuccessFactors**, **BambooHR**,
**LDAP / Active Directory**, **AWS IAM Identity Center**, **Azure DevOps**,
**Atlassian Cloud** and **Slack**. These prioritize report/API-key/SCIM/PAT setup.

| Connector | Inventory | Provisioning | Setup guide |
| --- | --- | --- | --- |
| Delimited file (CSV) | File accounts and configured entitlement columns | Optional API write-back | [CSV](../apps/api/src/modules/applications/connectors/definitions/csv/README.md) |
| Microsoft Entra ID | Graph users/groups and configured collections | Account lifecycle and memberships | [Entra](../apps/api/src/modules/applications/connectors/definitions/entra/README.md) |
| SCIM 2.0 | SCIM users/groups and direct memberships | Account lifecycle and memberships | [SCIM](../apps/api/src/modules/applications/connectors/definitions/scim/README.md) |
| Web services | Configured HTTP collections | Configured HTTP operations or protocol defaults | [Web services](../apps/api/src/modules/applications/connectors/definitions/webservices/README.md) |
| Identitybox platform | Tenant login users and platform permissions | Managed internally | [Platform](../apps/api/src/modules/applications/connectors/definitions/platform/README.md) |
| Workday | Complete JSON RaaS worker report | Import only | [Workday](../apps/api/src/modules/applications/connectors/definitions/workday/README.md) |
| SAP SuccessFactors | OData v2 User roster, active and inactive | Import only | [SuccessFactors](../apps/api/src/modules/applications/connectors/definitions/successfactors/README.md) |
| BambooHR | Cursor-paged employee roster | Import only | [BambooHR](../apps/api/src/modules/applications/connectors/definitions/bamboohr/README.md) |
| LDAP / AD | Paged users, groups, direct DN memberships | Import only | [LDAP](../apps/api/src/modules/applications/connectors/definitions/ldap/README.md) |
| AWS IAM Identity Center | Cursor-paged SCIM users/groups, per-user memberships | Account lifecycle and group membership | [AWS](../apps/api/src/modules/applications/connectors/definitions/aws-identity-center/README.md) |
| Azure DevOps | Graph users/groups and direct memberships | Import only | [Azure DevOps](../apps/api/src/modules/applications/connectors/definitions/azure-devops/README.md) |
| Atlassian Cloud | SCIM directory users/groups and memberships | Account lifecycle and group membership | [Atlassian](../apps/api/src/modules/applications/connectors/definitions/atlassian/README.md) |
| Slack | SCIM v2 users/groups and memberships | Account lifecycle and group membership | [Slack](../apps/api/src/modules/applications/connectors/definitions/slack/README.md) |

All thirty-three built-in connectors use the same definition mechanism, including CSV,
Microsoft Entra ID, SCIM, Web services and the Identitybox platform connector. Each
has a directory at `connectors/definitions/<connector>/` containing its implementation,
browser-safe `manifest.ts`, `registration.ts` and setup README. CSV/Entra configuration
shapes and validators live in their directories; SCIM/Graph protocol implementations
and strategy adapters live with their connectors. Shared transport, protocol wire
schemas, normalization limits and tenant orchestration remain common infrastructure.

`defineConnector()` combines a manifest, validator and factory into a
`ConnectorRegistration`. The trusted `connectors.registry.ts` explicitly assembles
all registrations and supplies both `validateConfig()` and `createConnector()`.
There is no separate factory path for the original connectors. Each registration
validates before construction. Configuration cannot load executable modules.

The browser-safe catalog derives connector type IDs, labels and available choices
from the same manifests; the API DTO uses that ID list too. A manifest selects a
focused CSV/remote/settings/platform editor. Its action list describes potentially
available operations; the executing connector's `supports()` remains authoritative
for the configured instance. The platform connector remains unavailable for manual
creation. Catalog code imports only metadata and types, never server factories.

Existing CSV, Entra, SCIM and Web services JSON configurations remain unchanged.
The twenty-eight form-based definitions retain `{version: 1, settings: {...}, objectTypes?: ...}`;
unknown fields and versions are rejected. They implement standard `user` and `group`
types, with custom collections available through Web services. Secrets remain in
the existing encrypted store or approved vault aliases. Destination/source-scope
changes still require a separate application, while credentials can be rotated.
Class inheritance, capability checks, isolated transforms, lookup and membership
verification retain their existing behavior.

To add a connector, create its directory with manifest, implementation, validator
and registration; add its manifest to the catalog and registration to the trusted
assembly. Add a database type migration for a new persisted ID and contract tests
for its actual operations. Moving definitions does not change persisted type IDs
or configuration and does not require an additional data migration. The previously
introduced migration identifier above is retained for migration-history continuity.

Imports use the existing all-or-nothing snapshot path and durable aggregation jobs.
Remote responses are bounded by the existing 1 MiB per-response, 100 MiB per-run,
20,000 accounts/entitlements and 100,000 memberships limits. Exceeding a limit,
malformed responses, incomplete/repeated pagination, referrals, or provider errors
abort before persistence. These are deliberately retained limits, not evidence of
100,000-identity single-application import support. Schema sampling reads a bounded
first page/report without modifying inventory. Unsupported provisioning fails before
an external write. Never infer employee termination or effective access solely from
absence in a permission-filtered roster. Verify service-user scope before enabling
missing-account or authoritative-source policies.

LDAP additionally requires an exact endpoint in deployment-owned
`LDAP_ALLOWED_ENDPOINTS`. Private directories are allowed only through that explicit
approval; TLS certificate verification remains mandatory. See the LDAP guide for AD
attribute settings, private CA trust, and the current range/nested-group limitations.

Provider contract tests use injected HTTP transports and LDAP sessions. They cover
pagination, credentials, malformed records, destination confinement, AWS membership
reads/patches, capability discovery and cleanup. These tests do not establish live
vendor compatibility or database migration execution. Each setup guide documents the
provider requirements and coverage limits that must be checked against a real tenant.

## SaaS aggregation and provisioning

Initialize the fresh-install baseline before starting the API and worker.
The ten connectors below are implemented using the same trusted definition catalog.
They import accounts, entitlement groups and direct memberships, and expose the
supported native lifecycle operations. Account creation uses lookup before sending,
retains the durable before-send marker, and requires reconciliation after uncertain
creation outcomes. Assign/unassign operates on existing provider groups; creation
or deletion of entitlement groups is outside these account action handlers.

| Connector | Aggregation | Provisioning | Setup guide |
| --- | --- | --- | --- |
| Notion | Workspace SCIM members/groups | Create, update, enable, disable, remove workspace member, assign/remove groups | [Notion](../apps/api/src/modules/applications/connectors/definitions/notion/README.md) |
| Figma | SCIM-managed organization users/groups | Create, update, enable, disable, delete, assign/remove SCIM groups | [Figma](../apps/api/src/modules/applications/connectors/definitions/figma/README.md) |
| Asana | Domain SCIM users/teams with cursor pagination | Create, update, disable, deprovision, assign/remove teams; reactivation unavailable | [Asana](../apps/api/src/modules/applications/connectors/definitions/asana/README.md) |
| Miro | Organization SCIM users/user groups | Create, update, enable, disable, delete, assign/remove user groups | [Miro](../apps/api/src/modules/applications/connectors/definitions/miro/README.md) |
| Datadog | Site-scoped SCIM users/managed teams | Create, update, enable, disable, delete, assign/remove teams | [Datadog](../apps/api/src/modules/applications/connectors/definitions/datadog/README.md) |
| GitHub Enterprise Managed Users | Enterprise SCIM users/groups | Create, update, suspend/unsuspend, permanent SCIM delete, assign/remove groups | [GitHub EMU](../apps/api/src/modules/applications/connectors/definitions/github-enterprise/README.md) |
| GitLab | Instance REST users/groups/direct members | Create, update, block/unblock, delete, assign/remove groups; requires instance admin | [GitLab](../apps/api/src/modules/applications/connectors/definitions/gitlab/README.md) |
| Zoom | Active, inactive and pending users, account groups/members | Create/invite, update, activate/deactivate, disassociate, assign/remove groups | [Zoom](../apps/api/src/modules/applications/connectors/definitions/zoom/README.md) |
| Okta | Users including deprovisioned, groups/direct members | Create, update, suspend/unsuspend/activate, delete after deactivation, assign/remove Okta-managed groups | [Okta](../apps/api/src/modules/applications/connectors/definitions/okta/README.md) |
| Google Workspace | Customer users/groups/direct user memberships | Create, update, suspend/unsuspend/unarchive, delete, assign/remove members | [Google Workspace](../apps/api/src/modules/applications/connectors/definitions/google-workspace/README.md) |

### Provider limits and operation semantics

Asana documents no SCIM reactivation API. The definition does not advertise Enable
and rejects reactivation via Update as well. Restore the member through Asana's
administrator controls and aggregate afterward. This is a provider limitation,
not a successful automatic provisioning operation. See the Asana setup guide for
its official provisioning and reactivation references.

The full GitLab definition uses its administrator REST API, because a GitLab.com
group SCIM token cannot update ordinary user profiles or govern instance lifecycle.
It rejects non-administrator credentials. Google/Okta OAuth uses signed assertions
through JOSE, with token destinations/scopes chosen by trusted code. Zoom implements
the separate `account_credentials` grant. Tokens are acquired per execution and
never cached across tenants. Google verifies access to the configured customer
before writes. Private keys remain in the encrypted/vault credential, not settings.
The shared editor supports conditional fields, choices and multiline credentials;
local credentials accept up to 65,536 characters to accommodate JSON key files.

Delete follows the documented provider operation: Zoom disassociates the account,
Notion removes workspace membership, Asana deprovisions, and GitHub EMU DELETE
permanently suspends/anonymizes the managed user. Activation/invitations and some
deletions can require provider-side processing or user action. Pending results
remain distinct from aggregation/read-back evidence. Unsupported state transitions,
read-only group sources, malformed/partial responses and provider error envelopes
fail explicitly. Group assignment can allocate provider seats or licenses.

### Account field mappings

The ten SaaS definitions opt into escaped native account paths. Map fields such as
`profile/login`, `name/givenName`, `name/familyName`, or `name/formatted` directly
from the attribute picker. The transform engine continues to produce flat target
identifiers; the trusted adapter expands those paths into nested JSON immediately
before the provider write. Whole-object mappings also work. Conflicting mappings,
prototype keys and sparse/out-of-range array indexes are rejected before sending.
`~1` and `~0` preserve literal slash/tilde field names. Existing connectors retain
their original literal target behavior. Account-creation lookup understands nested
schema paths too, so Okta's profile login participates in safe retry checks.

### Validation coverage

`saas-connectors.test.ts` exercises every provider with injected transports and
local RSA keys: offset/cursor/Link/header pagination, complete membership reads,
account sampling/lookup, every supported provisioning action, membership read-back,
OAuth signing and endpoint confinement, write markers, schema/type guards, provider
error envelopes and unsupported Asana reactivation. Existing connector contracts
cover the original 23 registrations and unchanged configurations. Frontend tests cover the
shared field/credential controls and prove that the catalog remains browser-only.
These checks do not substitute for database migrations or live tenant validation.

## Provider-owned authentication and setup

Protocol definitions own authentication policy (`requiresCredential`, `usesRuntimeCredential`,
`handlesAuthentication`), optional runtime-credential validation, public configuration metadata
and request hooks. `WebServicesConnector` always validates destinations and supplies bounded
signals and redirect rejection before invoking a trusted protocol request hook. Explicit HTTP
overrides receive a runtime-only credential policy; tenant configuration and scripts cannot set it.
Generic OAuth and non-protocol connections retain the default credential requirement.

The Entra definition now contains its token exchange, safe Microsoft diagnostics, external workload
alias resolution, subject/audience contract, federation form fields, Graph setup request, configuration
conversion and protocol validation. SCIM protocol validation is also resolved through the trusted
protocol configuration registry. Shared application handlers inspect capabilities and metadata;
they do not select authentication behavior by connector name. CSV write-back delegates these
capabilities to its configured web-services connection.

Definitions may contribute canonical operation handlers through `ConnectorRegistration.operations`.
The existing API registry registers them for both HTTP and MCP with the same tenant/admin guards.
Entra's `GET connectors/entra/federation` operation is owned by its definition. Manifest-owned
`configurationHelp` and `credentialInstructions` supply discovery/onboarding details; generic MCP
workflow guidance tells clients to follow those details. Saved application responses and
`GET applications/:id/federation` keep their existing response fields and derive their contents
from the connector's `configurationMetadata` hook.

`ConnectorConnectionError` is the shared opt-in boundary for safe, connector-assembled diagnostics.
Its Entra implementation lives in the Entra definition; HTTP/MCP and generic HTTP helpers depend
only on the generic error base. Raw provider bodies, assertions and secrets remain excluded.
The shared workload issuer signs bounded claims provided by trusted connector code and publishes
public keys. Entra owns its subject format and audience. Deployment key generation, persistence,
API/worker wiring and public issuer URLs are unchanged.

The connection editor dispatches through a trusted UI registry. `EntraConnectionFields.vue` owns
Entra authentication choices and trust details; generic connection components do not know its
workload alias or subject rules. Existing client-secret, external-provider and built-in federation
configurations, exact portal field labels, custom operations, sandbox restrictions and read-back
semantics remain supported.

## Additional enterprise SaaS definitions

Ten more trusted definitions cover Salesforce, ServiceNow, Box, Dropbox Business,
Zendesk, Freshservice, Smartsheet, Cisco Webex, Snowflake and Tableau Cloud. See the
[gap analysis and capability matrix](enterprise-connectors.md) for competitor
references, each adapter's exact inventory/write scope and setup guides.

Apply `1790000008000-enterprise-connectors` before creating these applications.
All use the shared settings editor and credential store. The REST adapters inherit
`ApiConnector` through `DirectoryApiConnector`, which only normalizes inventory and
independent membership evidence. Provider endpoints, credentials, pagination and
writes remain in their definition folders. Snowflake and Tableau inherit
`ManagedScimConnector`; moving pagination totals and object-valued patches are
explicit trusted behavior options, preserving existing definitions' defaults.

The manifest advertises only implemented actions. Dropbox suspension does not wipe
devices; Freshservice does not automate suspension/deletion; Smartsheet does not
expose destructive deactivation; Webex licenses are read-only entitlements. Tableau
`active=false` means unlicensed, not organization-wide suspension. Tokens must be
rotated through the credential mechanism; these additions do not add OAuth refresh.
`enterprise-connectors.test.ts` validates provider contracts using synthetic HTTP
transports. Live provider compatibility and permissions require separate validation.

## Twenty administrative integrations

The [additional enterprise connector matrix](enterprise-connectors.md#additional-administrative-connectors--2026-12-09) describes 20 more provider-owned definitions. They use the existing registry, shared editor, durable jobs and credential boundary. `administrative-utils.ts` contains normalization and data-shape guards only; it has no provider configuration or dispatch. AWS IAM signs with the official SDK, forwards signed requests through the same bounded transport and uses explicit application credentials. Apply `1790000018000-administrative-connectors` before creating the new application types.

## External network boundary

In production, customer connector destinations must be public external systems. HTTP connectors,
including OAuth token requests and pagination, use a dedicated HTTPS transport
that refuses redirects and checks every DNS answer when opening a socket. Private,
loopback, link-local/metadata, shared and reserved ranges are rejected, including
IPv4-mapped IPv6 and alternate IPv4 spellings. Mixed public/private DNS answers
fail closed. Local interface addresses and addresses resolving from the operator's
`APP_ORIGIN` and `PUBLIC_ORIGIN` are also denied, including public self-addresses.
Keep these origins accurate, including behind NAT; operators must enforce network
egress rules for any additional public addresses or unusual routing that maps
public destinations into internal services.

`NODE_ENV=development` allows local, private and self destinations, including HTTP, for local connector testing. All other environments retain the strict policy. `OIDC_ALLOW_LOCALHOST` cannot relax production connector policy.
LDAP requires LDAPS and operator endpoint approval. Production additionally
requires a DNS hostname and the same socket-level address checks. In production, approval cannot authorize private endpoints.
Production private-network connector configurations must move to external endpoints.
Customer JavaScript has no networking API and runs in disposable gVisor containers
with `--network=none`; it cannot connect to connectors, the runner host or internal
services. The operator-configured API-to-runner control connection is separate
from customer execution.
