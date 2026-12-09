# Application provisioning

See [identity and account type governance](identity-type-governance.md) for typed source policies, ownership, compatibility and named API connections.

> API: use `/api/v1/...` for the domain paths below. See the [management API](api.md) and discover methods and schemas at `/api/v1/operations`.

Provisioning policies are configured per application from **Applications → Provisioning policies**. Each application has a configurable default account type and separate policies for account types. Policies are disabled by default. Every configured account type has a tab automatically, including types with no saved policy yet. Select a tab to configure its actions; tabs show Enabled, Disabled or Not configured and mark the default account type. Save the policies together. Disable provisioning to keep a policy’s mappings without running it. Account types are added and removed under Account schema; removing an unused type also removes its disabled policy. Enabled policies, lifecycle references and account routing must be changed before removing a type. Enable each policy explicitly before provisioning can run.

A policy defines how an account is provisioned; intended access determines whether that account type is needed. Each policy selects an account type, declares required output attributes, and defines mappings for Create, Update, Enable, Disable and Delete. Configure lifecycle triggers separately under **Administration → Configuration → Lifecycle**. A mapping uses the same transformation rules as identity attribute mappings. Its input object is `identity`, with `id`, `displayName`, `email`, `kind`, `status` and `attributes` fields.

Account-type selection follows this order:

1. The account type configured for the entitlement entry in a role.
2. The entitlement's **Provisioning account type** setting.
3. The application's **Default account type** (explicitly stored; initially `user`).

Role editors expose an account-type selector beside each selected entitlement, so a role spanning applications can use a different type in each application. Leaving the selector at **Entitlement setting / application default** inherits the next setting. Included roles retain the selections configured on their own entitlement entries. Direct entitlement assignments use the entitlement setting or application default.

An identity can need the same entitlement on different account types through independent assignments. Fulfillment, intended membership checks and verification track each account type independently. Removing one assignment preserves access justified by another path on that account type. Multiple linked accounts of one type still require explicit account selection for access fulfillment.

The selected policy must match the required account type; an unconfigured or disabled type follows manual fulfillment. Policy mappings apply across identity types. Background refresh updates each enabled compatible account type, and creates a missing account only when intended access requires its type. Changes to entitlement account routing or the application default queue durable reconciliation. Lifecycle rules govern account enable, disable and deletion separately.

New field mappings start with **None — build with transformations**. All current identity attributes are automatically available to every provisioning transformation, including attributes added after a policy is saved. No input selection or naming is needed. In **Join fields**, select attributes directly and arrange them in the desired order. In **Custom JavaScript**, use identifiers such as `inputs.firstName` and `inputs.lastName`; expand **Available identity attributes** for a reference list.

Core identity fields are also available by identifier. Configured attribute values take precedence when their identifiers match core fields; saved explicit input aliases take precedence over automatic values to preserve existing scripts. A starting source can still explicitly select a core field. A source-free pipeline starts with `value = null`; a default-value step can supply a constant. The missing-result policy applies after all transformations. JavaScript continues to use the isolated runner and its existing execution and payload limits.


The provisioning editor opens on **Update account**. Outgoing attribute sync is configured beside identity attributes. Both editors identify the target account type. Add a mapping, choose its **Target account attribute** with searchable schema suggestions, and then choose the source. Custom connector field names and saved fields outside the schema remain editable. Preview the draft with an identity before saving and enabling automatic provisioning.

For a direct mapping, select a **Source identity attribute** and leave transformations empty or add formatting steps. The dropdown includes configured attributes and core identity fields. It shows configured attributes across identity types; missing fields follow the mapping’s configured missing-value behavior. Select Create, Update, Enable, Disable or Delete in the list on the left to edit its mappings on the right. Save all changes with **Save provisioning policies**.

```json
{
  "defaultAccountType": "user",
  "lifecyclePolicies": [
    {
      "enabled": true,
      "identityType": "human",
      "accountType": "user",
      "rules": [
        {
          "toStatus": "active",
          "action": "enable"
        },
        {
          "fromStatus": "active",
          "toStatus": "inactive",
          "action": "disable"
        },
        {
          "toStatus": "archived",
          "action": "delete"
        }
      ]
    }
  ],
  "accountPolicies": [
    {
      "enabled": true,
      "requiredAttributes": {
        "create": [
          "userPrincipalName",
          "displayName"
        ]
      },
      "mappings": {
        "create": [
          {
            "target": "userPrincipalName",
            "sourcePath": [
              "identity",
              "email"
            ],
            "transforms": [
              {
                "op": "lowercase"
              }
            ],
            "missing": "error"
          },
          {
            "target": "displayName",
            "sourcePath": [
              "identity",
              "displayName"
            ],
            "transforms": [],
            "missing": "error"
          }
        ],
        "update": [
          {
            "target": "displayName",
            "sourcePath": [
              "identity",
              "displayName"
            ],
            "transforms": [],
            "missing": "error"
          }
        ]
      },
      "accountType": "user"
    }
  ],
  "attributeSyncPolicies": []
}
```

Attribute synchronization is configured in **Identity configuration → Attributes → Sync targets**,
next to each attribute's source mappings. The attribute list shows incoming and outgoing
mapping counts; the selected attribute shows source applications/paths and outgoing sync and
provisioning mappings, including application, account type, action, field and enabled
state. Explicit named inputs are included in the dependency list. The outgoing editor uses the
account schema, identity attribute pickers, transforms and required-field controls.
It saves mappings for the selected identity type/application/account type together.
Transform-based mappings may read additional identity attributes; the screen flags
these dependencies for review rather than claiming complete JavaScript lineage.

Sync scopes are stored separately in `attributeSyncPolicies`, with `identityType`,
`accountType`, an ordered `mappings` array and a `requiredAttributes` array. Each mapping stores its own
`enabled` boolean; sync scopes have no enabled switch. Disabled fields are excluded from runtime
updates and their required-field checks, while remaining configurable and previewable. Enabling
a target is independent of enabling account provisioning or sibling targets. Each Update operation combines
enabled sync fields with the enabled Update provisioning policy. Update policy
mappings take precedence when both map the same target, and required fields from
both configurations are enforced. Create and lifecycle actions retain their own
mappings. Provisioning edits preserve saved sync scopes, with application-version
checks preventing stale edits across the two screens.

The canonical configuration requires `defaultAccountType`, `accountPolicies`,
`lifecyclePolicies` and `attributeSyncPolicies`. Old formats are rejected. Account
policies have no identity scope. Lifecycle scopes contain an identity type, account
type, enabled switch and explicit `rules`. Sync scopes have an account type, nullable
identity type (null means all compatible types), an ordered `mappings` array with
explicit per-target `enabled` booleans, and a `requiredAttributes` array.

Policy PUT is a complete replacement with an application version. Editors retain
the full loaded document and replace only their section; omitted sections are an
error, not silently restored by the server. Targeted sync saves preserve other
scopes and retain version checks. No lifecycle rule is implied by an empty list.

Provisioning is triggered by the work that requires it:

- Attribute sync (background identity refresh or an explicit single-identity refresh) queues an Update operation. It applies enabled sync mappings plus the Update policy and their required attributes to an existing linked account; it never creates a missing account or chooses a lifecycle action.
- Approved access grants and automatic role assignments can create a missing account using the Create policy, or update an existing account using the Update policy, before applying intended entitlements. Approved entitlement removals also apply the Update policy to existing accounts before changing memberships. Access removals preserve other valid assignment paths.
- Identity status changes queue the configured lifecycle action for every matching linked account. Each rule selects an optional previous status (omitting it means any status), a destination status, an account type and Enable, Disable or Delete. Rules for the same transition and account type cannot overlap. An explicit empty rule list, or a transition without a matching rule, leaves accounts unchanged. The application and lifecycle scope must be active/enabled. Account field mappings come from the account-type policy. An operation superseded by a later status change is skipped.

Aggregation reads account state and applies authoritative identity changes. It does not enqueue attribute write-back; resulting status changes still trigger lifecycle provisioning. Each resolved action applies its own mappings and required attributes. Operations run through the durable background worker with bounded retries and administrator retry controls. Account pages do not provide a generic Provision action.

Initialize an empty database with the current baseline before running the API and worker. Earlier schemas are refused without conversion. See [supported schema and scale](simplification-and-scale.md). Lifecycle operations retain
account ID, account type, previous/current status and origin. Built-in Identitybox
login enable/disable safeguards are system behavior, protected from configuration
edits; they are independent of user-defined external-application rules.

Legacy CSV account operations update local account records; access-request fulfillment for CSV applications uses manual tasks and source verification. Entra provisions users and direct group memberships through Microsoft Graph. Entra write operations require admin consent for `User.ReadWrite.All` and `Group.ReadWrite.All` in addition to the read permissions used by aggregation. Required user fields such as `passwordProfile` must be mapped according to the tenant’s account creation policy; fields whose names include password, secret, token or credential are not retained in the local account attribute record.

Approved authorization and role assignments are expanded to the identity’s account for that application. Automatic reconciliation tracks managed memberships separately in `provisioning_memberships`, so aggregation cannot erase provisioning ownership. Aggregation and verification own the observed membership records. Approved removal requests explicitly reconcile the selected target entitlements while preserving other valid assignment paths.


## Access request fulfillment

Requests have explicit grant/remove actions, independent workflow bindings, relational assignment links, operation tracking and a durable membership ledger. Execution and verification remain distinct.

**My work → Access fulfillment** lists the latest 100 request-linked application operations. Administrators see all; application owners and members of the assigned owner workgroup see their own tasks. Ownership is captured when the request is approved. Each operation identifies its application, identity, affected entitlements, expected access, and evidence. Account selection and retry are administrator actions; task owners can attest completion and request another verification check.

Approval is separate from fulfillment. A request can be approved while its application operation is pending, running, failed, awaiting verification, waiting for account selection, or awaiting manual work. The existing operation `status` describes execution; `fulfillment` describes the complete outcome. Do not interpret `succeeded` as proof of external access.

Entra membership changes are verified with a separate paginated read of direct group members. Write success never creates observed membership evidence. Failed or delayed reads leave verification outstanding and retry after a minute. If assignments change before verification, the operation is requeued against current requirements. Membership verification is bounded to 20,000 members / 100 pages per group. It does not verify arbitrary account attribute changes.

CSV, unconfigured, inactive, or provisioning-disabled applications generate manual tasks. An owner records completion evidence, then a successful full aggregation started after attestation must include the selected account and match the expected memberships. Attestation alone never verifies access. When there is no linked account, an administrator must import/correlate and select the account. Multiple linked accounts require explicit administrator selection. These request flows never choose an arbitrary account.

Provisioning workers serialize execution per tenant using a database advisory lock, including recovery and verification. Membership writes tolerate retries. Entra account creation requires a stable `userPrincipalName`, records the attempted username before sending the request, and checks for the account on retry. If an account is found without a durably recorded external ID (including after an uncertain attempt), it must be imported/correlated before retrying; the worker never silently adopts it.

## API additions

- `GET /api/v1/fulfillment`: authorized operation list, account choices and entitlement labels.
- `POST /api/v1/fulfillment/:id/account`: administrator selects `{ accountId }` belonging to the operation's identity/application.
- `POST /api/v1/fulfillment/:id/attest`: assigned owner/workgroup or administrator records `{ comment }`.
- `POST /api/v1/fulfillment/:id/verify`: schedules a fresh verification attempt.
- `POST /api/v1/fulfillment/:id/retry`: administrator retries execution.

## Validation

`apps/api/test/access-requests/access-removal.test.ts` covers assignment snapshots, already-satisfied removals, account ambiguity, overlapping grants, evidence freshness, changed requirements, paginated verification and safe retries. `access-removal.integration.test.ts` requires `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` for a disposable PostgreSQL database; it covers real approval concurrency, cancellation, RLS boundaries, durable provenance and manual-task permissions.

Live Entra execution and browser interaction still require validation in an environment with connector credentials and browser support.

## Provisioning provenance

Every new provisioning operation requires a durable `origin`. It records a source type, source ID, reason, and applicable source revision or assignment IDs. Supported causes are approved access requests, certification decisions, automatic role assignments and revocations, role configuration changes, attribute synchronization, aggregation reconciliation, and manual actions. Refresh operations reference the refresh task or mapping; aggregation operations reference the aggregation run. The database stamps the initiating actor, transaction correlation ID and timestamp. No identity attribute values or customer rule code are copied into provenance.

Application and identity provisioning histories show the reason; expand it for source references and attribution. The read-only `ProvisioningOperations` SCIM resource includes the origin as well. The existing tenant-scoped `audit_events` history records operation changes, execution attempts, retries, fulfillment and verification with the actor performing each change. Source references and the operation's identity, application and requested action cannot be changed after insertion. Manual retries retain the original cause and record the retrying actor in audit history.

Before each connector write, a separate committed operation update records the attempted connector action, operation attempt number and applicable account/entitlement IDs. Audit history retains these updates even if later local persistence rolls back. Connector calls receive the provisioning operation ID. An attempted write does not establish target-state success; existing fulfillment verification remains the evidence of observed access.

Every provisioning operation records an explicit origin. Unknown historical origins are unsupported in the fresh-install schema.

## Built-in platform connector

The Identitybox application uses the trusted local `platform` connector. It supports account creation/update, enable/disable/delete and entitlement assignment/removal through the same durable worker and operation history. Delete disables the target login while retaining authentication and governance history. No credential or transform mapping is needed: the worker supplies the governed identity ID and email directly. The built-in policy handles all identity types; login creation requires at least one intended platform entitlement.

Target grants are persisted separately from intended role/entitlement assignments. Request and certification fulfillment reads memberships back from the connector, recording observed account entitlement evidence before marking an operation verified. Overlapping grants remain additive. Removing the last usable administrator fails safely and can be retried after provisioning another administrator. See the README's Platform permissions section for migration and account-link behavior.

Each workgroup is also exposed as a regular group entitlement in the Identitybox application, named `Workgroup: <name>` with a stable `workgroup:<id>` external ID. The migration publishes existing workgroups; new and renamed workgroups update the catalog immediately. These entitlements use the existing entitlement directory, direct assignments, access requests, roles and certification flows. Provisioning adds or removes the account's explicitly linked identity in the actual workgroup; aggregation and verification read that membership back. Membership edits invalidate stale workgroup editors, and reconciliation repairs out-of-band changes. Removing a workgroup archives its entitlement while retaining governance history.

Workgroup membership grants no Identitybox login or administrative permission. An identity that also needs to sign in must receive the appropriate platform permission entitlement. As with other platform entitlements, provisioning workgroup membership requires an identity email for the linked platform account.

The attribute target editor uses `POST identity-configuration/types/:type/applications/:appId/attribute-sync/preview`
with `identityId`, `accountType` and draft `rules`. This administrator-only preview checks tenant,
identity type and account-type compatibility, evaluates the draft through the normal isolated
transform service even when a target is disabled, redacts sensitive output fields, and queues
no provisioning. The save endpoint no longer accepts a scope-level `enabled` property.

## Effective desired access

Provisioning and the identity access view share the SQL calculation in
`modules/provisioning/access-calculation.ts`. Active assignments contribute during
`[valid_from, valid_until)`. A role assignment contributes only when the identity's
current type is eligible for that role and every included role. Distinct assignment
origins remain separate; duplicate inheritance paths collapse, and execution
targets are deduplicated by entitlement and account type. Account-type precedence
is role-entitlement override, entitlement configuration, application default
(the required `defaultAccountType` field).

An active, currently valid but ineligible role assignment remains visible as
**Not effective**, with an explanation, zero coverage counts, and inclusion in
**Differences**. It contributes no desired access. A separate effective grant
can still justify the same entitlement. Observations remain independent; membership
supported only by an ineffective assignment appears outside desired access. Coverage
is entitlement-level evidence on active accounts, not proof that every account
target was fulfilled. Reading this view never revokes assignments or queues work.

This calculation describes current effective grants. Reconciliation scope must
include subjects whose access may need removal; request previews describe proposed
access; certification preserves snapshots; segregation-of-duties has its own
evaluation scope. Those calculations intentionally remain separate. No migration
is required; deploy the backend's additive access fields before the updated frontend.


### Canonical policy measurements

The resolver is an immutable snapshot owned by a request, operation or application
batch. It indexes account types, synchronization scopes and lifecycle transitions;
Update composition is memoized per scope within that snapshot. Enabled sync mappings
retain their array order, followed by enabled account Update mappings in their array
order. Account mappings replace all sync mappings for the same target; multiple
ordered mappings for a target within one source are retained. There is no global cache.

A local Node 22 microbenchmark compared the previous validator at `247c1ac` with the
canonical validator (median of five warmed samples; 500 lifecycle rules per scope).
These measurements describe policy computation only, not end-to-end throughput:

| Scopes | Previous validation (ms) | Canonical validation (ms) | Compile snapshot (ms) | Previous / indexed 100k account lookups (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 3.07 | 0.25 | 0.57 | 1.87 / 3.29 |
| 64 | 186.89 | 3.92 | 36.95 | 9.47 / 4.21 |
| 256 | 762.80 | 17.14 | 187.14 | 43.80 / 4.19 |

Validation uses one pass through scopes and rules. Snapshot construction has a real
upfront cost, which is why callers reuse it outside identity loops. Small single-scope
lookups were slower; there is no blanket performance claim. Run the current benchmark
from `apps/api` with `npx ts-node scripts/benchmark-provisioning-policy.ts`.

PostgreSQL 17 `EXPLAIN (ANALYZE, BUFFERS)` on equivalent isolated access-parity fixtures
retained 98 plan nodes and 132 shared buffer hits. The single sampled execution times
were 1.76 ms before and 3.65 ms after (planning 7.00 / 10.01 ms). This small, noisy sample
does not establish a database speedup or production-scale latency. Batch queueing still
uses one insert per application/account scope rather than per-identity reads; the
125-identity refresh integration test covers durable completion and audit attribution.


An additional synthetic queue-construction comparison used one application, 125 human
identities and one enabled sync mapping per account scope. The database adapter only
recorded insert calls, so these times exclude PostgreSQL and connector execution:

| Scopes | Previous / canonical construction (ms) | Insert statements (both) | Queued operations (both) |
| --- | ---: | ---: | ---: |
| 1 | 0.48 / 0.22 | 1 | 125 |
| 64 | 123.01 / 7.31 | 64 | 8,000 |
| 256 | 3,101.32 / 44.42 | 256 | 32,000 |

The operation counts are unchanged. These measurements show less repeated policy
interpretation in batch construction; they do not measure durable-queue throughput.

## Access fulfillment queue

**Administration → Access fulfillment** tracks application access changes originating
from approved access requests and access review decisions. It does not list every
lifecycle or attribute synchronization operation. **My work → Fulfillment tasks**
uses the same interface restricted to the current identity's assigned work and
workgroups; an administrator's personal queue does not include unassigned work.

The page opens on **Needs attention** (manual work, account selection and failures).
Other tabs show **In progress**, **Awaiting verification** and **Verified**. Search
matches recipients, applications and entitlements; application/status filters and
pages of 25 run on the server. Tab counts cover the authorized records matching
search/application/status filters, independently of the selected tab. The queue is
ordered oldest first with a stable ID tie-breaker. The selected operation shows
its next step, selected account and owner, and paginated required entitlements.
Requirements are from the worker's last evaluation; a removal may retain access
when another valid grant still requires it.

Administrators select eligible correlated accounts or retry failures. Assigned
fulfillers record manual completion evidence and can queue another verification
check. Attestation is separate from verification: read-back or a newer successful
full aggregation must establish the required state. **Check source again** queues
verification and does not start aggregation; administrators run aggregation through
Tasks. Missing-account work explains the need to import/correlate an account first.

The page refreshes every 15 seconds, retaining selection and evidence drafts.
Changes that move the selected operation out of its queue keep its detail visible
with an explanation. Direct links use `#fulfillment-admin/:id` or
`#fulfillment/:id`, with filters and page retained in query parameters. Request
oversight links to the specific operation; the administrator operation detail links
back to its originating request. Review campaign and item references are available
in operation details. Source reasons, attribution, IDs and execution attempts are
secondary details; completion evidence and source confirmation remain distinct.

The existing `GET fulfillment?scope=mine|all` array response remains available.
New read endpoints are:

- `GET fulfillment/queue?scope=&group=&search=&applicationId=&status=&offset=`:
  `items`, filtered `total`, per-group `counts`, `offset`, and `limit` (25).
- `GET fulfillment/applications?scope=&search=&offset=`: paginated application
  choices limited to the authorized fulfillment scope.
- `GET fulfillment/:id?scope=`: authorized operation context without loading all
  eligible accounts or entitlements.
- `GET fulfillment/:id/entitlements?scope=&search=&offset=`: paginated requirements
  with `present: true|false|null` (null means pending evaluation).
- `GET fulfillment/:id/accounts?scope=&search=&offset=`: administrator-only,
  paginated accounts matching the operation's identity, application and account type.

These reads retain tenant context and the existing administrator/active assigned
identity/workgroup visibility rules, including direct links. Existing mutation
permissions and durable execution/verification behavior are unchanged. No migration
is required. Deploy the API additions before the updated frontend.

## Identity access comparison

The identity **Access** view opens on **Entitlements**, with one row per entitlement
and explicit **Desired** (Yes/No), **Actual** (Present/Not observed/Inactive account
only), and comparison labels. A single **Show** filter offers all access,
differences and individual observation states; search, state filters, role drilldown
and pagination remain server-side. Counts describe the identity as a whole, independently of search and
role filters. “Outside desired access” means no effective assignment explains the
observed membership; it is a review signal, not an automatic revocation decision.

Select an entitlement or its reason count to open access details. Each effective
role assignment and direct assignment is listed separately with its source,
recorded reason and validity. Independent grants to the same role remain separate;
nested-role diamond paths do not multiply the same assignment reason. An
entitlement remains desired while any effective assignment contributes it.
Automatic grants are identified as managed by the assignment rule. This view is
read-only and does not remove assignments or change rules.

The **Roles** view shows whether each current assignment is effective, how it was
assigned, and how many distinct underlying entitlements were observed on active
accounts. Ineffective assignments remain visible without suggesting actual role
membership was observed in an application.

Actual state is collected account-membership evidence, not a live target check.
Observation times are shown where available; missing evidence is labeled “Not
observed”, not proof of absence. Inactive-account evidence remains visible in the
detail panel. Latest provisioning is explicitly application-level history and does
not establish that a particular entitlement was provisioned or observed.

Role assignment validity links resolve the originating grant item to its parent access request. The request insight page receives the request ID, not the individual item ID.

Access detail overlays group desired and observed summaries above assignment reasons, account evidence and application provisioning. Supporting records use compact lists; provisioning fields use labeled values. The layout stacks on narrow screens.

Within Roles & access, Entitlements and Roles use prominent segmented controls with item counts and a filled active state.

Identity details provides history through the History tab; the header no longer duplicates that action.
