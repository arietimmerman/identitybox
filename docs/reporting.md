# Search and reports

> API: use `/api/v1/...` for the domain paths below. See the [management API](api.md) and discover methods and schemas at `/api/v1/operations`.

Administrators can open **Administration → Search & reports** to query identities,
accounts, workgroups, roles, entitlements, applications, access requests, request items, and approvals. Start with a dataset or template,
add filters, and run the search. Results remain visible while editing; a notice
identifies results that no longer match the editor.

The Filters, Columns, Summarize, Save report, and Saved reports panels open one at
a time. The frontend uses one visual filter editor. Expression syntax remains
supported by the HTTP/MCP validation, query and export operations; saved definitions
continue to use the same query model.

## Account and workgroup directories

**Accounts** and **Workgroups** use a focused shared directory that queries the
reporting engine with fixed default columns. Searches run on entry and after a
short debounce. Search, pagination, CSV export and record links remain available.
Accounts additionally filter by status, account type and correlation; application
and identity links retain their scope. The URL preserves these ordinary filters
and the page when opening a record and returning to the directory.

Account columns show application and linked identity names, **Uncorrelated** for
missing identity links, and **Manually correlated** for manual links. Correlation
includes both automatic and manual links. Account detail retains manual linking,
resetting correlation and history. Bulk tagging applies only to selected rows;
changing filters or pages clears the selection.

**Open in reports** carries the current dataset and filters to **Search & reports**.
Column selection, grouping, measures, relationship inspection and saved-report
management live there. Legacy directory URLs containing a serialized `query`
redirect to that editor with the complete definition unchanged. An advanced report
record link returns to its report editor; ordinary directory links return to their
original filtered page. Invalid or mismatched directory definitions show an error.

Workgroup detail retains staged member additions/removals, server pagination and
optimistic version checks. Creation remains available beside the directory.
The Workgroups reporting dataset retains member conditions/counts and ownership
relationships; these use tenant-scoped queries. No database migration is required.

## Access requests and workflow insight

Open **Administration → Operations → Access requests** for a tenant-wide directory.
Search by request ID, requester or recipient name/email, access or application name;
filter by request status
and grant/removal action. Each row identifies the requester, requested access and its
recipient, alongside action, item approval status, request status and submission time.
Names and emails distinguish requester and recipient, including people with the same
display name. Requests covering multiple recipients or access items occupy multiple rows; pagination
counts these items. Search and pagination run on the server. Opening a request
shows all recipients and targets, request comments, item decisions and reasons,
submitted workflow steps, completed and pending approvers, decision timestamps and
comments, and steps that are upcoming or were not reached. Sequential approvers
waiting their turn remain distinct from pending decisions. The workflow uses the
snapshot stored at submission; future approvers resolve when their step starts.
Identity and workgroup labels reflect their current names. Approval is separate
from the displayed provisioning operations, verification and attestation outcomes.
Request configuration remains under **Configuration → Request configuration**.

Request details and submitted-request approval history link known approval records
to **Approvals** using `#access-approvals?id=<approval-id>`. These links open the
specific record, including waiting and completed approvals. An assigned approver
can view their item; tenant administrators can inspect any item in their tenant,
including when their login has no linked governed identity. Submitted-request history warns non-admin requesters when an item is assigned
to someone else; opening an unauthorized link also shows an access warning. Unknown or cross-tenant IDs return not found. Administrator read
access does not grant decision authority: only the assigned approver can decide a
pending approval in the current pending workflow step. The ordinary Approvals
page continues to show the signed-in approver’s pending inbox.

**Search & reports** includes three datasets: **Access requests** (one row per
submission), **Access request items** (one row per recipient/target), and **Access
approvals** (one row per resolved approver/step). Follow relationships to requester,
recipient, requested role or entitlement, application, and approver. Request items
include requester/recipient/access names and workflow progress; approvals include
status, comment and decision time. Step indexes are zero based. Approval rows are
created when a step starts; future steps are visible in request details, rather
than appearing as pending approval rows. Pending-request and pending-approval
templates provide starting points. These datasets support filters, summaries,
saved reports and CSV export through the same allowlisted query compiler and
administrator guard. Request IDs in request report results open workflow insight.
For example:

```text
items.any(recipient.any(email = "recipient@example.test") AND approvals.any(status = "pending"))
```

This selects requests where the same requested item matches both conditions.
Starting from request items also supports detail expansion through approvals without
combining unrelated collections. All relationships and name lookups remain tenant
scoped. The administrator request-detail operation reads a request without requiring a linked governed identity. Request-directory and relationship indexes are included in the baseline.

## Shared identity conditions

The identity directory's **More filters → Identity conditions** and a role's
**Assignment rule → Match identity conditions** use the same visual filter builder,
typed field catalog and server-side query compiler as Search & reports. Combine
all/any/not groups, configured identity attributes and related accounts, applications,
roles or entitlements. Related conditions retain the same-record semantics described
below. Directory quick filters apply alongside the identity conditions; reset clears
both. Sorting and pagination remain on the server.

Automatic assignments consider active identities only. **Preview matching identities**
shows the total and a sample of up to five active matches; editing conditions clears
that preview. An empty condition group matches every active identity. Saved rules
are validated against the current tenant's catalog, then evaluated by the existing
durable assignment worker. Revocation removes rule grants while preserving manual
grants. The dedicated single-attribute editor has been removed. Stored single-attribute
rules continue to run and open as equivalent isolated JavaScript when edited; new
visual rules use identity conditions.

The frontend owns the reusable `shared/components/QueryFilter.vue` and
`shared/query-model.ts`; `IdentityFilterEditor.vue` adds identity-specific field
loading and optional previews. Backend selections share the allowlisted reporting
compiler and tenant catalog, including custom attribute identifiers and relationship
scoping. No client SQL or JavaScript is evaluated to implement visual conditions.

## Request-recipient permission rules

In **Who can people request access for?**, **Add identity rule** adds the same
advanced filter editor alongside self-service, manager and matching-attribute
permissions. The overview shows each rule as **Who may request → Who they may
request for**, with readable condition summaries and Edit/Remove actions. Adding or
editing a rule opens a focused view with two equally visible panels: **Who may
request?** and **Who may they request for?** Choose **All active people** or
**People matching conditions** for either side, for example Helpdesk requesting for
contractors. New rules start with recipient conditions so you must add a condition
or explicitly choose all active people. Use Add rule/Done to return to the overview,
then Save request permissions. Cancel discards changes to the rule. Both sides of
the same rule must match. Each rule adds permission; a match through any existing
or advanced rule is enough.

Empty requester conditions allow every active requester to use that rule. Empty
recipient conditions allow requests for every other active identity. The separate
self-service setting always controls requests for yourself. Conditions are validated
before saving and enforced before recipient-search pagination, individual recipient
lookup, access-removal browsing, and grant/removal submission. Submission checks
current policy and data again, so selecting a recipient earlier is not authorization.
The existing limit of ten permission rules includes these advanced rules. Policies
store the filters in their existing delegation JSON; no database migration is needed.

## Suggested filter values

Value inputs offer a pick list of configured choices (including identity lifecycle
statuses, account kinds and role kinds) and values already stored in this tenant.
Focus the input and type to narrow suggestions. This works in the shared visual
builder for directory filters, assignment rules, reports and related-record filters.
Suggestions are examples: you can still enter another value. Boolean fields offer
true/false; date fields use the date picker.

For **is one of**, select or enter each value and press Enter or Add. Values appear
as removable chips, preserving numbers, booleans and strings containing commas.
Stored suggestions are fetched on demand, with a 50-value limit and a bounded
server query. Large lists invite more typing; unavailable suggestions never prevent
manual entry. Only the reporting field allowlist is searchable; connector secrets
and arbitrary JSON paths remain unavailable.

## Expressions through HTTP and MCP

```text
status = "inactive" AND accounts.any(status = "active")
roles.any(name = "Finance") AND accounts.none(application.any(name = "Payroll"))
accounts.count(status = "active") >= 2
accounts.any(entitlements.any(privileged = true))
NOT (email empty OR status in ["inactive", "archived"])
```

`AND` binds more tightly than `OR`; parentheses override precedence. Use `NOT` for
negation. Relationship predicates `any`, `none`, and `count` can nest up to three
relationships. Conditions in a single `any` match the same record; two separate
`any` expressions can match different records. Text literals use JSON double
quotes. Available operators depend on field type. Date values use ISO dates or
ISO timestamps. `empty` includes missing/null and empty strings or arrays;
`isNull` specifically tests missing/null. `false` and `0` are real values.

Configured scalar and multivalued identity attributes appear with their identity
type in the field picker. Their stable expression identifiers are generated from
the identity type and attribute key. Objects, arbitrary JSON paths, connector
configuration, and credentials are not exposed.

## Relationships and counting

Effective roles include inherited roles. Assigned roles are direct assignments.
Both honor active assignment status and validity dates. Assigned entitlements
and observed account entitlements are separate relationships; observed access
is not inferred from an intended role assignment.

Tables default to one row per starting record. Counts use independent correlated
queries, so an identity with two accounts and three roles appears once with
counts two and three. Clicking a count opens paginated related records.

Choose a detail relationship in Columns to expand linked records. Paths may
contain at most one collection, avoiding unrelated collection cross-products.
Filters on the starting record select parents; detail filters constrain the
expanded child records. Parents with no matching child remain as blank detail
rows. Other collections remain counts. Column order is configurable.

Summaries support up to three scalar groups and ten measures: row count,
distinct starting-record count, and numeric sum/average/minimum/maximum. Row
count includes blank parent rows in expanded reports. Distinct count counts each
starting record once per group. Related-field grouping requires a detail path.
Use **View records** to drill into a group.

## Saved reports and export

Saved reports store query definitions, not historical data. Private reports are
visible only to their owner. Shared reports can be read and copied by other
administrators in the tenant; only the owner can edit or delete them. Updates and
deletions require the current revision. Deleted or incompatible fields fail
validation rather than silently changing the query.

CSV exports use the current definition, selected output columns and sorting.
They include at most 10,000 rows and protect spreadsheet formula cells. Oversize
or timed-out exports return an error without a partial file. Exports are returned
as `{csv, filename, total, executedAt}` JSON for the application's authenticated
request helper, then downloaded by the browser.

## API and operational limits

All routes require authentication and tenant administrator access:

- `GET /api/v1/reporting/catalog`
- `POST /api/v1/reporting/validate` — `{definition, expression?}`; returns canonical definition and expression.
- `POST /api/v1/reporting/query` — `{definition, expression?, offset?, limit?}`.
- `POST /api/v1/reporting/export` — `{definition, expression?}`.
- `GET/POST /api/v1/reports`, `GET/PUT/DELETE /api/v1/reports/:id`.
- `POST /api/v1/reports/:id/run`, `POST /api/v1/reports/:id/export`.

Version 1 definitions contain `dataset`, `filter`, `columns`, optional `detail`
(`path`, `filter`), `groups`, `measures`, and `order`. Filters are typed condition,
Boolean group, or relationship nodes. The catalog is the field/relationship
allowlist; client-supplied SQL and JavaScript are never executed.

Defaults: 25 rows per page, maximum 100; 50 conditions; Boolean depth five;
relationship depth three; 30 columns; 100 KB definitions. Interactive SQL has a
10-second timeout and export SQL a 30-second timeout. A query returns its page
and total from one PostgreSQL statement. Logs include dataset, result row count,
and duration, without filter literals or result records. The library currently
lists the latest 1,000 accessible saved reports.

The baseline includes `saved_reports`, its owner foreign key, library indexes, audit triggers and RLS. Charts, schedules, delivery,
and historical report snapshots are outside this version.

## Validation

```sh
npm run build
cd apps/api
node --require ts-node/register test/reporting.test.ts
node --require ts-node/register test/reporting.integration.test.ts
```

The PostgreSQL integration test requires `TEST_ADMIN_DATABASE_URL` and
`TEST_DATABASE_URL` pointing to a disposable test database. It applies migrations
and creates isolated test tenants. It checks same-record matching, role
inheritance, multiple-account counts, summaries, custom attributes, paging,
private/shared ownership, revisions, tenant isolation, and exports.

Browser acceptance: create a nested relationship query; switch editors; insert a
nested visual filter; run; reorder columns; expand account details; group and
drill down; save/reopen/share/copy/delete; export CSV. Check narrow screens,
keyboard operation, stale results, and missing fields. Test expression validation through the API.
