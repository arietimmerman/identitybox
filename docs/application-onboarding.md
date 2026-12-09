# Application onboarding and aggregation

See [identity and account type governance](identity-type-governance.md) for typed source policies, ownership, compatibility and named API connections.

Application setup starts with **Connection**, followed by **Account schema**, **Operations**, and **Provisioning policies**. Web services operations have a dedicated top-level tab using the shared operation editor. General details, identity source, correlation and import policy remain separate configuration tabs; Data and Imports provide inventory links and import history. Start new applications with the connection settings and save the required general details before schema detection. Provisioning policies are configured per identity type/account type pair. Their application default is overridden by entitlement account-type settings and then by the account type on each role entitlement entry. Configure status-driven account actions and identity status keys in **Administration → Configuration → Lifecycle**.


Tenant administrators can open **Applications → Onboard application** to configure a delimited-file or Microsoft Entra ID application. Existing applications without a connector can be configured there too. Identity types, attributes and mappings are managed separately under **Identity configuration**, not in application onboarding. Run `npm run migration:run` before using these features.

## Configuration

| Shared settings | Meaning |
| --- | --- |
| Name and description | Catalog identity and purpose; names are unique within the tenant. |
| Owner | Optional accountable identity or workgroup, separate from the logged-in administrator. Workgroups can contain zero or more identities. |
| Lifecycle | Active, inactive or archived; only active applications aggregate. |
| Missing-record behavior | `keep` (default) retains unseen records and their memberships for review. `disable` marks absent accounts disabled and absent groups inactive and removes their observed memberships. Neither changes the external application. |
| History | Every aggregation records status, counts, timestamps and safe failure information; configuration and inventory changes are audited. |

Connector type is fixed once configured. An Entra directory cannot be changed in place because external IDs belong to that directory. Create another application instance instead. Client IDs/secrets can be rotated. Configuration updates use the record version to reject stale saves.

## Delimited files

Choose comma, semicolon, tab or pipe. Files must be UTF-8 with a header row; a UTF-8 BOM, CRLF/LF line endings, quoted separators, escaped double quotes and quoted multiline fields are supported. Header names are exact and case-sensitive. Empty/duplicate headers, inconsistent row lengths, malformed quoting, empty IDs/usernames and duplicate IDs fail the entire import.

Configure:

- Stable account ID column (required): use an immutable source ID, not a mutable email address.
- Username column (required).
- Optional status column and the exact value meaning active. Other values mean disabled. With no status mapping, status is unknown.
- Optional groups column and separator within each cell. Trimmed, distinct nonempty group values become `group` authorizations and account memberships. The group value serves as its stable external ID and name. CSV currently infers entitlements from memberships; it does not import a separate entitlement catalog with richer metadata or groups with no members.

Example (`groups` separator `|`):

```csv
id,username,department,active,groups
101,alice@example.com,Engineering,true,Readers|Developers
102,bob@example.com,Finance,false,Readers
```

Upload a file and select **Upload and aggregate**. The browser sends the file contents as JSON `{ "csv": "..." }`; the server enforces the raw 5 MiB file limit. Original files are not retained. All parsed fields, including source IDs/usernames, remain in `Account.attributes`. Full snapshots replace the JSON object, so removed columns disappear. CSV values remain strings; identity mappings perform explicit conversions. The account inventory displays imported entitlement memberships alongside each account.

Limits: 20,000 accounts, 500 columns and 100,000 memberships per upload. Empty account files are rejected to prevent accidental full retirement. There is no incremental CSV merge mode.

### Download inventory

For CSV applications, open the application's **Overview** or **Imports** tab and use **Download CSV**. Choose accounts, entitlements, or account entitlement memberships. Downloads cover the application's complete stored inventory across all object types and statuses, independently of directory pagination. Inactive and archived CSV applications can also export their stored records.

Account exports include stable internal/external IDs, username, account type, status, correlated identity ID, last observation time and custom attributes. Entitlement exports include IDs, type, name, description, status, privilege flag, ownership and attributes. The `attributes` column contains a JSON object to preserve custom field names and typed values. Membership exports include both account and entitlement IDs, external IDs, object types and names, plus source and observation time; these are stored access records, separate from requested access and provisioning outcomes.

Files use UTF-8 with a BOM, comma separators, quoted fields and CRLF records. Spreadsheet formula prefixes are escaped with an apostrophe. These inventory downloads use a fixed schema; they are not copies of uploaded files or directly reusable import templates.

The tenant-admin-only `applications/:id/export?kind=accounts|entitlements|memberships` query is exposed through the authorized management API operation. It returns `header`, `csv`, `filename`, `count` and `nextCursor`; pass `after=<nextCursor>` for subsequent batches of up to 500 records. The browser combines all batches into one download and reports progress. Batches read current data rather than a shared snapshot, so export after aggregation and provisioning finish when consistent cross-file results are needed. Server memory is bounded per batch; the completed file is assembled in browser memory.

## Microsoft Entra ID

Configure a directory tenant UUID, app-registration client UUID, client secret and additional user/group properties to select. The connector uses server-side OAuth client credentials with the Graph `.default` scope and only fixed Microsoft global-cloud endpoints. Lifecycle and membership writes use the provisioning policy and connector operations; aggregation itself is read-only.

Set `OIDC_ENCRYPTION_KEY` to a base64-encoded 32-byte key before saving secrets (the existing encryption facility is shared). Store this key securely and consistently across API instances. Client secrets use AES-256-GCM bound to tenant/application IDs, live in a separate table, and are excluded from responses and audit snapshots. Blank secret input on edit retains the current secret.

Grant and admin-consent **application** permissions `User.Read.All` and `GroupMember.Read.All`. The latter supports basic group properties and membership; selecting richer group properties may require `Group.Read.All`. Hidden memberships require `Member.Read.Hidden`. Extra selected user properties can also require additional permissions. Permission failures fail aggregation rather than committing a partial inventory. See Microsoft's [user-list API](https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0), [membership API](https://learn.microsoft.com/en-us/graph/api/group-list-members?view=graph-rest-1.0), and [permission reference](https://learn.microsoft.com/en-us/graph/permissions-reference).

The connector collects:

- `/users`: IDs, principal names, display names, mail, account-enabled state and configured additional properties.
- `/groups`: IDs, names, descriptions, visibility and configured additional properties.
- Each group's direct `/members`: memberships for users collected above. Nested groups are not expanded. Optional service-principal, directory-role and license collections are configured under **Object types**; see [connector object types](connector-architecture.md#multiple-account-and-entitlement-types).

Graph returns selected properties, not every possible user/group property. All properties actually returned for each user/group are preserved in JSONB. Property names are validated; arbitrary URLs, filters and executable expressions are not configuration options.

Every collection follows `@odata.nextLink` until complete, restricting links to the same collection under `https://graph.microsoft.com/v1.0/`. Malformed pages, invalid continuation links, pagination loops and redirects are rejected rather than treated as complete snapshots. HTTP 429/503/504 receive up to three bounded retries respecting `Retry-After`; long waits require a later manual retry. These behaviors follow Microsoft's [pagination](https://learn.microsoft.com/en-us/graph/paging), [throttling](https://learn.microsoft.com/en-us/graph/throttling) and [client-credentials](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow) guidance.

Aggregation streams bounded provider pages into PostgreSQL staging. Complete-run uniqueness and reference checks precede atomic publication. Per-response and request deadlines remain enforced; see [supported schema and scale](simplification-and-scale.md). Schedules are supported through Tasks. National clouds, certificates/federated credentials and delta tokens are not implemented.

## Authoritative HR sources

Open **Applications → Configure → Identity source** and enable **Create and update identities from this application**. Select an identity type and configure display-name and email paths relative to raw account attributes (for example `displayName` and `email`). Configure that application's custom attribute sources under **Identity configuration → Attributes → Sources**. All required attributes must be supplied for newly created identities.

On import, the application owns identities through its application ID and each account's stable external ID. It creates missing identities, updates display name, email and mapped attributes of existing source identities, and links their HR accounts. Attribute mappings use the existing transformation engine; JavaScript requires the isolated runner. The normal correlation step then handles remaining unlinked accounts. Accounts already linked to a different identity are rejected rather than reassigned. Identity, account and entitlement changes commit together; invalid mappings or changed configuration roll back the import.

Repeat imports retain identity IDs. Unmapped identity attributes and existing identity lifecycle states are preserved. Missing or disabled source accounts do not automatically deactivate identities; missing-account policy continues to apply to local accounts and entitlements only. Changing an existing source's identity type does not migrate its identities. Disabling authority stops automatic identity creation and updates; existing identities and links remain.

The application API accepts `authoritativeSource: {"identityType":"human","displayNamePath":["displayName"],"emailPath":["email"]}`. Set it to `null` to disable; omission preserves the saved setting. Import responses include `identities: {created, updated}` counts. Existing applications default to no authoritative source; apply migrations before using this feature.

The CLI `tenant:create <name> <email> --demo` configures People HR as an authoritative source with ten attribute mappings. Workspace and Engineering Hub correlate by employee ID. Seed data is imported using the same persistence, authoritative-source and correlation services as normal imports.

## Account correlation

Open **Applications → Configure → Correlation** to choose how imported accounts link to existing identities. New applications default to **Disabled**.

- **Standard attribute mapping** compares an account attribute with an identity attribute. Enable **Ignore case** for case-insensitive text matching. Numbers and booleans retain their types; whitespace is not trimmed.
- **JavaScript function** computes a value from the account and matches it exactly against the selected identity attribute. Define `function transform(account)`; the account exposes `externalId`, `username`, `status` and `attributes`. Return a string, number or boolean, or `null` to skip the account. This requires the configured isolated transform runner.

For example, map account `attributes/mail` to identity `email`, or map account `attributes/employeeId` to identity `attributes/employeeId`. Paths use `/` for nesting, `~1` for a literal slash and `~0` for a literal tilde. CSV attributes remain strings, so use JavaScript when numeric conversion is needed:

```javascript
function transform(account) {
  const value = account.attributes.employeeId;
  return value == null || value.trim() === '' ? null : Number(value);
}
```

Correlation runs during each import and only links an account when exactly one identity in the same tenant matches. Configure up to 20 ordered rules, mixing attribute matching and JavaScript. Use Add fallback rule, Move up and Move down to set priority. Missing or blank values and zero matches advance to the next rule. The first unique match wins. Multiple matches stop correlation for that account and leave it unlinked. Accounts that exhaust all rules are counted as unmatched. Existing links are preserved. A script failure or invalid result fails the import without changing inventory. The import result reports linked, unmatched and ambiguous account counts.

In **Accounts**, use **Manually correlated** to find links saved through **Link identity** or **Change identity**. These accounts also display a manual correlation label in the directory and account details. **Reset manual correlation** clears the identity link and manual status immediately; the next aggregation applies the configured correlation rules. No match (or an ambiguous match) leaves the account uncorrelated. Resetting does not delete the account or its observed memberships; those memberships are no longer attributed to the previous identity. The reset requires confirmation and rejects stale account versions.

Apply the manual correlation migration before using this feature. Historical links have no reliable manual/automatic provenance and are not included in the manual filter. Reset is available only for accounts marked as manually correlated. Authoritative identity sources and the built-in Identitybox application retain their own linking behavior during aggregation.

The application API accepts `correlationConfig` in one of these forms:

```json
{ "mode": "disabled" }
{ "mode": "attribute", "accountPath": ["attributes", "mail"], "identityPath": ["email"], "ignoreCase": true }
{ "mode": "javascript", "identityPath": ["email"], "code": "function transform(account) { return account.attributes.mail ?? null; }" }
```

For ordered fallback, use `{ "mode": "rules", "rules": [ /* attribute or javascript configurations in priority order */ ] }`. Existing single-rule configurations remain supported. All configured JavaScript keys are evaluated before applying matches; a script error fails the import even if an earlier rule could match.

Omitting `correlationConfig` on update preserves the saved configuration. Saving changes takes effect on the next import.

## Consistency

A durable task streams batches into an isolated PostgreSQL staging generation, validates the complete generation, then publishes accounts, entitlements, memberships and success status in one transaction. A failed fetch or database write leaves inventory unchanged. Upserts use stable application-scoped external IDs and preserve identity links, account kind, entitlement ownership and privileged classification. Memberships for observed accounts reflect the full snapshot; unobserved accounts follow the configured keep/disable policy. Repeated imports retain account and entitlement record IDs.

Only one run per application can be active. Changing configuration during fetching rejects that run at commit. Runs interrupted by a process crash can be retried after 15 minutes; expired runs cannot later commit. Execution is synchronous in this first version, so reverse proxies need appropriate request timeouts. A client disconnect does not cancel an already-started import; check the history before retrying. Importing is observational and does not provision or deprovision external access.

## Identity configuration and types

**Identity configuration** is the administration page for identity types, attribute definitions and source mappings. Every tenant starts with **Human** (`human`), including tenants created after the migration. Administrators can create types such as `non-human` or `contingent-worker`, each with a stable key, editable display name and description. Keys are lowercase letters, digits, underscores or hyphens and cannot be renamed. Types are tenant-isolated, versioned and audited.

Each type has its own attribute definitions and mappings. For example, Human can define `department` as a string while another type uses the same key with a different data type. An identity's existing `kind` field now references a configured type key rather than a fixed human/workload enum; it still defaults to `human`. Core fields such as display name and email remain separate from custom JSON attributes.

Select a type to add typed attributes (`string`, `number`, `boolean`, `object`), including multi-valued and required flags. Required attributes can only be introduced before the type has identities, to avoid invalidating existing data. Select an attribute to edit its display name, value type, required flag or multiple-values flag under **Properties**. The key stays fixed. Updates validate existing identity values and reject incompatible changes. **Remove attribute** requires an inline confirmation and atomically removes the definition, its source mappings and its stored values from identities of that type; raw application accounts are preserved. Creating a type does not create identities. Authoritative identity sources and account correlation are configured per application.

The forward migration keeps existing Human identities and creates a Workload type for tenants that already have workload identities. Previously shared definitions and application mappings are copied to each existing type, preserving prior behavior and values. New types start with an empty schema and no mappings. There is no implicit inheritance between types.

## Mapping after aggregation

Open **Identity configuration → Attributes**, select an attribute, then open **Sources**. Add one or more application/source-attribute pairs. Only one source editor is expanded at a time; missing-value policies and transformations are under Advanced options. Configure mappings after inspecting imported account attributes. A mapping is stored for each `(tenant, identity type, application)` independently of connector configuration; one application can supply different mappings to multiple types. Attribute source saves update all affected application mappings atomically and use a revision to reject stale edits; mappings for other attributes are preserved. The existing application mapping API continues to use a mapping version. Required definitions are respected when applying mappings.

A rule specifies a target key, a source property path, a sequence of transforms, and missing-value behavior (`skip`, `clear`, `error`). The API represents paths as arrays of literal keys, e.g. `["profile", "department"]`; the UI uses `/` separators for nested paths, `~1` for a literal `/` within a key, and `~0` for a literal `~`. For example, the CSV column `profile/department~name` uses the UI path `profile~1department~0name`. Supported transforms are trim, lowercase, uppercase, number, boolean, split, join and default. They do not execute custom JavaScript or access environment variables/network services. Numeric/boolean conversions are strict: `false` becomes false, not a truthy string. `default` supplies a string which later steps can convert.

Example:

```json
{
  "target": "department",
  "sourcePath": ["department"],
  "transforms": [{"op":"trim"},{"op":"lowercase"}],
  "missing": "skip"
}
```

For an imported account, the attribute **Preview** tab shows its transformed value and checks the selected type's attribute definitions. Save mapping changes before previewing or applying. **Apply to identity** selects an existing active identity of that type, validates its merged attributes, links the account and writes the values atomically. Accounts and target identities have paginated selectors. The API also enforces that the target identity belongs to the selected type and tenant. An account already linked to a different identity cannot be reassigned through this endpoint. Unmapped identity fields and raw account attributes are preserved. Aggregation can link accounts using the application’s correlation configuration. Applications explicitly configured as authoritative sources also create and update their own identities. Mapping provenance is recorded through configuration and identity/account audit events.

Multiple source fields from the same application are ordered fallbacks: the first resolved value wins, including false, zero, empty strings and explicit clears. A missing source with the skip policy tries the next field; clear and error policies stop fallback. Duplicate application/path pairs for an attribute are rejected. Between applications, applying a mapping explicitly replaces its target attributes. Authoritative sources apply their mappings during imports. Automatic cross-source precedence, bulk manual application and scheduled mapping evaluation require a later policy layer. Preview and apply evaluate current configuration/data; apply revalidates rather than trusting preview output.

## API

All endpoints require a tenant-bound session and tenant administrator privileges.

- `GET/POST /api/v1/applications`; `PUT /api/v1/applications/:id` with `version` to edit.
- `POST /api/v1/applications/:id/aggregate` with `{csv}` for CSV or `{}` for Entra.
- `GET /api/v1/applications/:id/inventory?offset=0`: up to 100 accounts and 100 entitlements, counts, `accountEntitlements` (account ID, authorization ID and name for memberships of accounts on this page), and the last 20 runs.
- `GET /api/v1/workgroups/selector-options`: the shared searchable, paginated identity/workgroup owner picker.
- `GET/POST /api/v1/identity-configuration/types`: list/create types (`key`, `displayName`, optional `description`).
- `PUT /api/v1/identity-configuration/types/:type`: edit type metadata with its unchanged `key` and `version`.
- `GET/POST /api/v1/identity-configuration/types/:type/attributes`: list/create type-specific definitions (`key`, `displayName`, `dataType`, optional `multiValued` and `required`).
- `GET /api/v1/identity-configuration/types/:type/identities?offset=0`: up to 100 active identities of this type, returning `{items,total}`.
- `PUT/DELETE /api/v1/identity-configuration/types/:type/attributes/:id`: edit properties or remove the attribute and its values; both require the current definition `version`.
- `GET/PUT /api/v1/identity-configuration/types/:type/attributes/:id/sources`: read/save `{sources,revision}`; each source has `applicationId`, `sourcePath`, `missing` and `transforms`. Save the revision returned by GET.
- `POST /api/v1/identity-configuration/types/:type/attributes/:id/applications/:appId/accounts/:accountId/preview` and `/apply`: preview/apply only the selected attribute; apply requires `{identityId}`.
- `GET/PUT /api/v1/identity-configuration/types/:type/applications/:appId/mapping`: read/save `{rules,version}`. Use version `0` for a new mapping.
- `POST /api/v1/identity-configuration/types/:type/applications/:appId/accounts/:accountId/preview`.
- `POST /api/v1/identity-configuration/types/:type/applications/:appId/accounts/:accountId/apply` with `{identityId}`.

The former application `identityMappings` field, application mapping endpoints and unscoped attribute-definition endpoint have been replaced by the type-specific identity-configuration APIs above.

Validation includes CSV edge cases and exact size limits, safe transforms, mocked Graph pagination/throttling/failures and API aggregation, HTTP authorization, database tenant isolation, JSON snapshot replacement, failed-import preservation, repeat imports, missing-record policies, encrypted secret redaction, default Human seeding, custom types, type-specific schemas/mappings and wrong-type target rejection. Live Entra verification requires a customer app registration and consented credentials; no live directory was used during implementation.

## Identity attribute presentation

In **Identity configuration → Attributes → Properties**, set a **Section** to group an attribute on identity profiles, or select **Hide from identity details** to omit it. Blank sections appear under **General**. Section names are trimmed and limited to 120 characters. Existing attributes remain visible by default. These are presentation settings: hidden values remain stored and available to APIs, searches, mappings, and processing.

Identity details open on **Profile**, with section cards and a compact overview. **Accounts**, **Access**, and **Provisioning** have separate tabs; technical record fields are available under **Record details**. Apply the attribute presentation migration with `npm run migration:run` before starting the updated API.

## SCIM and web services applications

Connectors now follow a shared inheritance model: the abstract basic connector is
extended by web services, which is extended by SCIM and Entra. A generic web-services
connection can select the same SCIM or Entra protocol preset and override individual
operations. See [Connector inheritance](connector-architecture.md) for the runtime,
configuration and extension contract. Existing connector configurations remain valid.

Entra, SCIM and web services share **Connection**, **Resources** and **Operations**
editors. Create, update, enable, disable and delete can use connector defaults,
custom HTTP requests, or be disabled. Provisioning attribute mappings use a shared
editor with one selected operation visible at a time. CSV applications can enable
**API write-back for account changes** to use the same operation engine while
continuing to import their observations from files. Without write-back, CSV is
import-only and cannot perform account provisioning.

Choose **SCIM 2.0** or **Web services** under Application settings → Connection.
Both support manual/scheduled aggregation, authoritative sources, correlation, attribute
mapping, provisioning policies, and automatic access-request fulfillment. Initialize the fresh-install baseline before starting the API and worker.

Connections use a public HTTPS base URL and bearer-token, basic, OAuth client
credentials, or no authentication.
Tokens/passwords go in the credential field, are encrypted using the existing
application secret store, and are never returned with application configuration.
Leave that field blank when editing to retain the credential. Base URLs cannot be
changed after creation: create a separate application for a different destination.
Private addresses, cross-base requests, DNS rebinding, and redirects are rejected.
The existing `NODE_ENV=development` plus `OIDC_ALLOW_LOCALHOST=true` exception also
allows local connector fixtures; it does not allow arbitrary private networks.

### SCIM 2.0

Configure Users/Groups paths, page size (1–1000), and whether to aggregate groups.
The connector reads `Resources` with `startIndex`/`count` pagination and maps
`id`, `userName`, and boolean `active` to accounts. Groups and direct user members
become entitlements and memberships; nested groups are not expanded. The endpoint
must return complete direct group memberships. Aggregation is atomic: malformed or
incomplete pages do not replace the inventory. An explicitly empty complete source
is accepted and applies the configured missing-account policy.

Account creation uses POST and requires a provisioning mapping for `userName`.
Updates and enable/disable use SCIM PATCH; deletion uses DELETE. Group membership
assignment/removal uses PATCH on Groups. This connector requires PATCH support;
it does not fall back to a destructive full PUT. Extension schemas can be included
in the mapped `schemas` field. Protocol reference: [RFC 7644](https://www.rfc-editor.org/rfc/rfc7644.html).

### Web services operations

The Operations page presents a searchable list grouped by account and entitlement type. Select a row to edit its execution mode, HTTP method, path and request/response handlers alongside the list. Unsaved settings stay with their operation when switching rows; **Save application** commits the configuration. On smaller screens the editor appears below the list.

Each account type has **Aggregate accounts**, Create, Update, Enable, Disable and Delete entries. Each entitlement type has **Aggregate entitlements**, Assign and Remove entries. Separate aggregation requests are supported for the default `user`/`group` types as well as additional types. Requests have independent pagination and their results are combined before membership and typed-ID validation. Account and entitlement handlers return the existing `{accounts, authorizations, memberships, next?}` shape, with unused arrays empty. Account `accountType` and entitlement `kind` default to the row's configured type.

SCIM and Entra inherit their default user/group readers until a custom type aggregation is configured. An override replaces that reader, so the connector does not fetch its default collection again. Unmodified group readers can still relate memberships to IDs returned by custom account readers. Native Entra collections have an **Aggregation source** selector, allowing administrators to choose the built-in reader or configure custom HTTP aggregation. When using the built-in license collection, custom user inventory must retain `assignedLicenses` in account attributes.

The **Generic operations** section includes **Aggregate accounts and entitlements** plus account and membership writes. A generic aggregation request can read mixed object types; separate per-type readers are optional. Explicit generic HTTP writes apply to any configured compatible type without its own override. Built-in SCIM/Entra write defaults remain limited to user/group. A custom per-type reader replaces that type's records from an existing combined import. A configured disabled collection blocks full aggregation to protect against an incomplete source inventory; enable it or restore its default before importing. CSV aggregation remains file-based, and its API write-back operations list contains account and membership writes only.


Generic aggregation offers a visual **Record type mapping** editor for accounts and entitlements. Configure a field path in each normalized record (for example `attributes/category`), exact value-to-type rules and a default type. Rules use first-match order and compare string values case-sensitively; missing/unmatched fields use the default. Classification runs after response handling on every page and during schema sampling. Memberships without types are resolved by unique external IDs across the complete snapshot; if an ID appears under multiple types, return explicit `accountType`/`entitlementType` in each affected membership. Unknown target types and ambiguous memberships fail the import. More complex classification can be implemented in the isolated response handler by returning explicit record and membership types.

Configure aggregate, create, update, enable, disable, delete, assign, and unassign
separately. Each operation has an enabled switch, HTTP method, relative path, and
optional request/response JavaScript. Disabled operations fail without an HTTP
request. Paths may use `{externalId}` and `{entitlementId}` placeholders. Without a
request script, POST/PUT/PATCH send the provisioning attributes as JSON; GET/DELETE
have no body. Without a response script, the parsed response body is used directly.

Scripts use `function transform(context) { ... }` and the existing isolated runner
(`TRANSFORM_RUNNER_URL` / `TRANSFORM_RUNNER_TOKEN`, gVisor runtime, two-second execution
limit). There is no in-process fallback. Scripts cannot perform network requests;
they return a request description. Credentials are attached by the connector after
script execution and are not supplied in the script context. Store credentials in
the credential field, never in scripts, which are ordinary configuration.

Request context includes `action`, `attributes`, `externalId`, `entitlementId`,
`operationId` for account/access-request writes, and `request`. Aggregation supplies
`page` (starting at 1), `next` and `request`. Return `{path, method, headers?, body?}`.
A body may be JSON or a raw string, allowing form or XML payloads. Reserved transport
and authentication headers cannot be overridden. For example:

```javascript
function transform(context) {
  return {
    ...context.request,
    headers: context.operationId ? { 'Idempotency-Key': context.operationId } : {},
    body: { profile: context.attributes }
  };
}
```

Response context includes `response: {status, headers, body}` plus the operation
context. Body is parsed JSON when possible, otherwise text; an empty body is null.
Create must return `{id: 'external account ID'}`. Other writes return an object or
null. Non-2xx responses fail even when a handler returns a value; DELETE/unassign
allow HTTP 404 for already absent resources.

Aggregate handlers return `{accounts, authorizations, memberships, next?}`. `next`
is a path within the configured base URL; omit it or return null when complete.
All pages are collected and validated before inventory changes. Example handler:

```javascript
function transform(context) {
  const body = context.response.body;
  return {
    accounts: body.users.map(user => ({
      externalId: String(user.id), username: user.login,
      status: user.enabled ? 'active' : 'disabled', attributes: user
    })),
    authorizations: [],
    memberships: [],
    next: body.nextPage || null
  };
}
```

Groups use `{externalId, name, kind: 'group', attributes}` and memberships use
`{account: 'external account ID', authorization: 'external group ID'}`. Membership
references must resolve within the complete snapshot, and IDs must be unique.
Account status is `active`, `disabled`, or `unknown`.

### Limits and retry behavior

Requests are bounded to 256 KiB, responses to 1 MiB, and script input/output to
256 KiB. Use small aggregation pages when scripting. Aggregation stages at most 1,000 records per collection per batch; total inventory is not buffered in the worker. Remote downloads have a one-hour deadline. The shared guarded HTTP transport imposes
a ten-second per-request timeout. Runner tenant quotas also apply.

Creation attempts are recorded before sending the request. If the outcome is
uncertain, the worker refuses to blindly repeat creation. Aggregate and correlate
the existing remote account before retrying. A returned external ID is persisted
before local account and membership updates. Membership scripts should implement
idempotent assignment/removal for worker retries. Successful writes do not prove
access: SCIM/web-services request fulfillment waits for a successful full aggregation
after the write before marking access verified. Configure scheduled aggregation for
ongoing verification.

### Ready-made integrations

Application type includes Workday, SAP SuccessFactors and BambooHR HR sources;
LDAP/Active Directory inventory; and AWS IAM Identity Center, Azure DevOps,
Atlassian Cloud and Slack. Select a type to see its setup fields, provider guide
and supported operations. Credentials use the same encrypted/vault controls as
other connectors. HR, LDAP and Azure DevOps currently import inventory only.
AWS, Atlassian and Slack provide account lifecycle and group membership writes.
See the [connector catalog and setup guides](connector-architecture.md#built-in-connector-definitions)
for exact scope, required plans/permissions and deployment prerequisites.

The application type catalog also includes Notion, Figma, Asana, Miro, Datadog,
GitHub Enterprise Managed Users, GitLab, Zoom, Okta and Google Workspace. These
provide aggregation and account/group provisioning through native SCIM/REST APIs.
The [SaaS connector matrix](connector-architecture.md#saas-aggregation-and-provisioning)
links setup guides and documents provider limits, including Asana's unavailable
reactivation API and GitLab's instance-administrator requirement. JSON/private-key
credentials use the multiline encrypted/vault control, never connection settings.
Initialize the fresh-install baseline before starting the API and worker.

## MCP onboarding

Administrators can perform onboarding through the same management operations using MCP. Start with
`workflow_guide` for `application-onboarding`, then discover `connectors`. Connector details expose
configuration schemas and settings defaults; `POST connectors/:id/validate` validates configuration
locally before saving. Related schemas describe mappings, correlation, object types and provisioning
policies. See [MCP connection and workflow guidance](mcp.md).

## Missing accounts after aggregation

New applications default to **Remove missing accounts (retain history)** under Import
policy. A successful complete import removes accounts absent from the source from
current inventory, including their observed memberships. It does not write to the
source or remove the governed identity. Account revisions, deletion evidence and
former identity correlation remain available in Object history and the identity's
History tab with related changes enabled. If an account returns later, it starts a
new account episode and runs through normal correlation.

Administrators can instead keep missing accounts and their memberships unchanged,
or mark missing accounts disabled. Removal and disable modes also mark missing
entitlements inactive. Existing applications retain their explicitly stored policy.

An optional integer percentage limit (0–100) stops the **entire import** when the
number of missing accounts divided by the pre-import account count exceeds the
limit. Equality is allowed; 0 blocks any disappearance, 100 allows even an empty
complete import, and blank means no limit. New accounts do not dilute the denominator.
The limit applies to removal and disable modes. A failed import leaves inventory,
correlations and history unchanged and reports the missing/total counts in the task
error. Partial downloads and invalid generations never apply missing-account handling.
Apply database migrations before using these settings. Historical provisioning
operations remain retained; their current account reference is cleared on removal,
while the previous reference remains in history.
