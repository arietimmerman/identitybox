# Object history

Identitybox keeps operational data in typed PostgreSQL tables and records changes in a shared, append-only revision store with an administrator history browser. This is a recorded-state history model, not an event-sourced replacement
for the domain database.

## Administrator experience

For an identity, open **Identities → select an identity → History** or use the
**View history** shortcut in its header. The timeline stays inside the identity page,
shows the identity's name, and includes related account/access/governance changes by
default. Uncheck the related-changes option to see only the identity record's changes.
The History tab is preserved in the URL (`#identities/<id>?tab=history`) for reloads
and sharing. History loads only when the tab is opened, and keeps server-side pagination.

Entries distinguish assignments from observed access additions/removals, summarize
changed fields, and show recorded reasons when available. Actor emails are resolved
from the current tenant user directory; the immutable actor ID is retained, and is
used when the user cannot be resolved. Opening a comparison uses the shared, keyboard-accessible large dialog; closing it
returns focus to the triggering button and preserves the timeline and loaded pages. Loading errors can be retried with Refresh; empty timelines
explain the recording boundary.

The shared explorer remains available at **Administration → Operations → Object history**.
History links on accounts, entitlements, roles and applications open it with the
object and related changes selected. Select any registered object type, search
objects by name prefix, and include archived/deleted objects. Object lists and event
lists use server-side pagination; event pagination uses a bigint sequence represented
as a string so JavaScript cannot lose precision. A page contains at most 100 events.

The standalone explorer uses the same responsive page padding, Operations heading and
section spacing as other administration pages. Embedded identity history retains its
parent page layout.

The listing leads with the object name, with labeled action badges aligned in a
dedicated Change column, followed by up to
three changed-field labels (and a remaining count), the recorded reason, actor and
recording date/time. Assignment and observed-access actions retain distinct wording.
Full reasons and impersonator attribution are available in the detail overlay.

Select **View change** to open a large overlay without leaving the listing. The overlay
shows the actor, recorded time and reason above field-level before/after comparisons.
Each field is labeled Added, Removed or Changed relative to the comparison state;
before/after values use separate columns with subtle color cues. Small screens place
the field heading above its two values. Missing fields and recorded nulls remain
explicitly distinct. Deletions explain that the last recorded values are being shown.
Revision, object and actor IDs, request/job correlation, transaction change set and
full recorded state are available under **Technical details**. Loading and retryable
errors appear inside the overlay, and a failed comparison clears the old values. Select another loaded revision
of the same object to compare nonadjacent revisions. Nested attributes are compared
by field; arrays are compared as values. Missing and null remain distinct. Secret
values are never recovered by the history UI.

**Include related changes** follows references captured at write time, including both
ends of correlation changes and the identity associated with an observed membership
at that time. It does not rewrite old event ownership after an account is re-correlated.
Changes to a large role are recorded once, not copied to every affected identity.
This timeline is not an exhaustive expansion of indirect role effects.

The optional **Look up state at a specific time** section keeps point-in-time lookup
out of the main scanning flow. **View as recorded by** returns the most recent stored state at a selected recording
time, including deletion tombstones and explicit absence of known history. Timestamps
are capture times, not commit watermarks, and sequences are insertion order, not
commit order. Refresh the timeline to pick up transactions that committed after a
previous page was loaded. This API is not a CDC feed or a transaction-consistent
cross-object snapshot. Existing assignment validity dates remain in their snapshots;
this does not implement general bitemporal correction or historical effective-access
recalculation.

## Persistence

| Table | Purpose |
| --- | --- |
| Existing typed domain tables | Authoritative current state, relational constraints and fast current queries |
| `history_types` | Supported source tables and typed foreign-key reference mappings |
| `object_history` | One full JSONB state per meaningful change, or a deletion tombstone; indexed predecessor reference |
| `history_change_sets` | Tenant/transaction grouping, actor, impersonator and request/job correlation |
| `history_subjects` | Indexed reverse references to affected objects, captured from both old and new rows |
| `history_objects` | Searchable directory with current display label and retained deleted-object entries |
| `account_observations` | Small current freshness records, separate from account business revisions |

History writes happen inside the domain transaction. An error capturing history rolls
back the business mutation. The restricted application database role can read history
within its tenant and cannot directly insert, update or delete revisions. RLS applies
to history tables; partition children have no application grants. API history operations
also require the existing tenant administrator guard. They are exposed through the
authorized domain-operation registry shared by HTTP and MCP.

All existing audited business/configuration tables participate, including relationship
rows, applications, identity configuration, identity providers, workflows, scheduled
tasks, certifications and provisioning records. Specialized audit writers continue to
remove ciphertext and uploaded CSV content before storage. Authentication tokens and
OIDC temporary secrets remain excluded; account freshness is deliberately not a new
business revision. Derived `tagged_objects` records are not an independent audit source;
actual tag assignments are audited.
Tenant lifecycle commands maintain their separate `tenant_lifecycle_events` audit;
`tenant_forks` is their operation state. Both enforce tenant RLS and deny direct
application-role writes. The history-policy test enumerates this exception, and
fork integration tests verify request/completion attribution and event isolation.


The source table's foreign keys define reference mappings. UUID references buried in
JSON are not guessed or interpreted as relational references. Existing provenance
JSON stays in snapshots. When adding a table or relationship, its migration must add
an audit trigger and update `history_types` and its reference map. A missing policy
on an audited write fails closed.

`audit_events` is the current history-backed view used by certification and audit
consumers. Before-state is read from the preceding revision rather than copied into
every new event. The fresh-install baseline has no historical audit store or upgrade
path; existing installations require an explicitly recreated database.

## Aggregation

Connector batches are staged durably in PostgreSQL with at most 1,000 rows per collection.
Only a complete, validated generation is published atomically.
Accounts, entitlements and observed memberships use statement-level audit triggers
with PostgreSQL transition tables. Each changed object still receives its own revision,
previous-revision link and history subjects, including both old and new references.
The trigger writes these records in sets rather than issuing the full audit query
sequence for every row. Actor, impersonator and request attribution stay on the
transaction change set. Metadata-only updates remain excluded, and any audit failure
rolls back publication. PostgreSQL manages transition-table storage; inventory rows
are never collected into a JavaScript audit array.
Indexed temporary tables support set comparisons. Only changed business values update
accounts/entitlements. Unchanged memberships retain their IDs, versions and history;
only actual additions/removals or source changes produce membership events. A removal
followed by re-addition creates a new membership episode, linked through its account
and entitlement history subjects.

Account freshness is updated in `account_observations`, not by rewriting full account
payloads. TypeORM virtual fields and the reporting view `accounts_with_observation`
combine that timestamp with direct provisioning observation timestamps. Membership
freshness follows its account's complete observation. Certification snapshots,
identity access queries, CSV export and fulfillment verification use this same
freshness interpretation.

The import remains atomic: staged reconciliation, business history and freshness
commit together. Missing-account policies support removal (the default for new applications), disabling,
or keeping prior records, with an optional percentage limit that rejects the whole import.
Removal captures account tombstones and former identity references after recording observed
membership removals; both remain in the identity timeline. Historical provisioning operations
are retained with their current account reference cleared. See [Import policy](application-onboarding.md#missing-accounts-after-aggregation).
Snapshot validation remains in force. An incomplete snapshot must not be published as complete. Connector collection
limits and their in-memory snapshot contract have not been removed: bounded SQL
payloads do not mean end-to-end streaming. A tenant can have many applications, but a
single source exceeding connector limits needs a separate streaming connector design.

## Scale and operational boundaries

`object_history` and `history_subjects` have 16 hash partitions by tenant. Indexes
support tenant/object/type history and timestamp lookup without scanning JSON.
Current-state queries do not touch revision storage. Hash partitioning provides
bounded partition count and tenant pruning; it is not an automatic sharding or
retention solution. There are no broad JSON GIN indexes.

Retention/export and cross-shard tenant routing require explicit operational policies;
this change does not automatically delete historical personal data. The predecessor
and object-directory foreign keys deliberately prevent casual pruning. Archive designs
must preserve those references or replace them through an explicit migration.

For repeatable smoke measurements, create a disposable PostgreSQL 17 database whose
name includes `bench`, apply migrations, and run:

```sh
HISTORY_BENCH_DATABASE_URL=postgres://.../identitybox_history_bench \
  HISTORY_BENCH_OBJECTS=1000000 node apps/api/scripts/benchmark-history.mjs
```

The benchmark writes real current rows and audited revisions, then measures current,
object-history, related-history and tenant-history reads under the application role.
It reports warm p50/p95 latency and `EXPLAIN (ANALYZE, BUFFERS)` plans. It retains its
synthetic tenant for inspection. It is not a production SLA, mixed-load benchmark,
large access-graph benchmark or evidence of arbitrary retention capacity.

Global role graph/certification locks, on-demand effective-access expansion, general
bitemporal correction, historical effective-access reports, asynchronous projections
and automatic archival remain separate follow-up work. They are not prerequisites
for viewing individual object and relationship changes, but matter for broader
historical governance analytics.

## Validation

Run `test/history/history.test.ts` with disposable `TEST_ADMIN_DATABASE_URL` and
`TEST_DATABASE_URL`. It checks atomic rollback, no-op suppression, ordered pagination,
state reconstruction, comparison, secret rotation redaction, deleted objects, old/new
correlation subjects, membership removal evidence, freshness, CSV export, tenant
isolation and restricted-role immutability. Run the full API suite and web build/tests
for integration regressions; database skips do not count as successful database tests.

### Recorded benchmark

On the disposable local PostgreSQL 17 instance, one tenant with 1,000,000 real role
rows plus their history was loaded in approximately 418 seconds (including statistics
collection and 100 further revisions). Warm query p95 over 30 executions was 1.47 ms
for a 50-row current list, 0.97 ms for object history, 2.34 ms for related history and
1.50 ms for tenant history. These timings measure SQL plus local driver round trips,
not the complete HTTP/UI flow. The fixture is one object type and does not establish
performance for millions of access edges, large JSON documents or years of revisions.

### Recorded verification

- Workspace build passed.
- Final focused API/PostgreSQL checks: 33 passed, none skipped. This includes real
  HTTP/SCIM history authorization and validation, history immutability and coverage,
  aggregation, account freshness/export, governance, certification, impersonation,
  reporting and demo import flows.
- Frontend component/unit tests: 72 passed, including history navigation, deleted
  object discovery, bigint cursor preservation and comparison rendering.
- Transform runner: 15 passed; 2 live gVisor checks skipped.
- The broad API run was not green. Its initial 16 failures included contract-fixture,
  reporting-fixture and demo failures corrected and verified in the final focused
  run. The remaining failures reproduced on the unchanged checkout against a fresh
  database (authentication expectations, approval eligibility, correlation/refresh,
  MCP and provisioning fixtures). Do not describe the complete API suite as passing.
- No browser-driven visual acceptance test or production deployment was performed.
  Migrations and load tests used disposable databases only.

### Identity history UI verification

The identity History tab, header shortcut, related-change defaults, URL preservation,
identity switching, lazy loading, readable actor/access labels, comparison rendering
and retry/empty states are covered by Vue component tests. The updated frontend
suite has 74 passing tests. Seven focused API/architecture tests cover tenant/admin
authorization, field summaries, actor labels and history persistence. Workspace
builds pass; no browser-driven visual acceptance test was performed.

### Object history interface checks

Component tests cover opening and closing the comparison dialog without reloading the
timeline, bigint revision selection, same-object comparison choices, retry after a
failed comparison without showing stale values, deleted-record explanations and
missing/null value distinctions. These checks do not establish browser layout or
live database behavior.
