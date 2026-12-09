# Administration dashboard

**Administration → Dashboard** (`#dashboard`) is the initial administration destination. Switching areas still remembers the last visited page. The dashboard and `GET /api/v1/administration-dashboard?days=7` API require authenticated tenant administrators and use the normal actor/tenant transaction and RLS context.

## Metrics

- **Current inventory:** retained identities (with active count), accounts excluding deleted status (with active count), configured applications, and active roles.
- **Identity activity:** additions, entering inactive status, entering active from another known status, and physical deletions.
- **Account activity:** inventory additions, entering disabled status, entering active from another known status, and removals. Removal means entering deleted status or physically deleting a record that was not already recorded as deleted.
- **Governance progress:** sampled uncorrelated-account totals and observed access explained by effective role assignments, with trends and coverage breakdown.
- **Needs attention:** actionable pending approval work items, undecided reviews in overdue active campaigns, failed provisioning operations, active accounts linked to non-active identities, and active accounts without identity links. Uncorrelated service/shared accounts are not automatically inappropriate.

Activity supports rolling **7-day** and **30-day** periods, with the preceding equally long period alongside each metric. Half-open timestamp ranges share one database time boundary. Inventory and outstanding work are current and independent of the activity period. Dates use the viewer's locale. Refresh reloads the summary; errors offer retry rather than displaying zero statistics.

Cards and attention rows link to investigation destinations, not necessarily exact result lists underlying the metric. History links select the object type; they do not automatically constrain the explorer to the dashboard's period.

## Counting and evidence

Activity uses `object_history` and predecessor snapshots. Each metric counts distinct objects per period. An object can appear in multiple metrics or both periods, so these values are not a net inventory reconciliation. Ordinary edits and unchanged aggregation observations do not become status transitions. A soft-deleted account later physically deleted is not counted again solely because of the physical deletion.

Additions include imported records and mean added to Identitybox inventory, not necessarily created on a target system. Approval, connector execution and observed access remain separate evidence; activity figures do not establish successful provisioning.

History before recording began is not backfilled. Status updates without a recorded prior status are excluded from transition counts; a warning appears when either period contains such updates. Zero means no qualifying recorded changes, not proof that no external changes occurred.

All counts run in one SQL statement for a consistent database snapshot. Current counts read domain tables; history reads cover at most 60 days with indexed predecessor lookups. No identity lists or role-membership expansion are sent to the browser. The baseline includes a partial tenant/time index for identity/account history. Aggregates are computed on demand with a 15-second query timeout. This is not a benchmarked performance claim or a cached background rollup.

## Validation

`test/dashboard/dashboard.test.ts` checks admin guards, tenant/actor delegation and allowed periods. Its PostgreSQL case exercises migrations/history capture, repeated transitions, soft/hard deletion, ordinary edits, distinct counts and tenant separation; it requires disposable `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL`. Frontend tests cover period selection, metric presentation, links and errors/retry. Also run builds and API contract tests. Component checks do not establish browser appearance, live SQL behavior or production performance.


## Correlation and assignment coverage

Governance progress uses durable hourly PostgreSQL snapshots. The administration page reads saved aggregates; it never expands the tenant's role graph. **Tasks → Governance metric collection** shows the last success, next eligible run and failure message and can queue collection now. Collection uses the existing pg-boss worker, a per-tenant transaction lock, bounded tenant discovery (five at a time), SQL-side aggregation and a five-minute statement timeout. A failed collection rolls back its snapshot, retries after five minutes and leaves the prior successful sample visible. Manual queue requests record the authenticated actor and time. Derived metric snapshots and collection state are tenant-isolated via forced RLS and are not independent business history sources.

Run the background worker to collect metrics; new tenants become eligible automatically. The UI shows a waiting state before the first sample and a stale-data notice after two hours without a successful sample. Normal collection does not backfill history; explicitly created demo tenants receive the labeled scenario described below. Snapshots are retained; automatic retention is not implemented. Charts/tables return at most one sample per UTC day over the selected period, plus a separate latest sample and comparison baseline. The baseline uses the last sample no more than two hours before the period start, or the first sample after it. Exact comparison timestamps are displayed; missing days are not zero counts.

**Uncorrelated accounts** counts all retained accounts except deleted status whose identity link is null, including disabled/service/shared accounts. This differs deliberately from the active-account-only attention row. Lower counts are marked as improvement, but reductions may result from deleting inventory as well as correlating accounts. The denominator (total non-deleted accounts) is shown for context.

**Observed access explained by assignments** counts distinct account–entitlement pairs on active accounts that match a valid role or direct entitlement assignment for the correlated identity and provisioning account type. Nested roles use cycle-safe `UNION` expansion; overlapping roles do not multiply observed memberships. Assignment validity windows, role identity-type eligibility, active entitlement status, role-specific account-type overrides and application default account types follow provisioning's desired-target semantics. This measures entitlement memberships, not the number of distinct entitlement definitions in the catalog.

The observed denominator is split into mutually exclusive categories:

1. Explained by roles (also takes precedence if a direct assignment exists).
2. Direct entitlement assignments only: also included in assignment coverage.
3. No matching assignment on a correlated account.
4. Memberships on an uncorrelated account, which cannot be matched to identity assignments.

Higher assignment coverage is marked positively; change is expressed in percentage points, not percent growth. No observed memberships yields **No observed access**, not 100% coverage. The dashboard separately counts distinct desired identity–entitlement–account-type targets through roles and how many have no observed membership on an active account. Multiple accounts may satisfy a target; each observed account–entitlement pair still counts once in the coverage denominator. Source freshness and provisioning outcome remain separate; do not broaden access solely to improve this metric.

Additional tests cover collector locking and durable scheduling, progress direction and zero denominators. The optional PostgreSQL test covers nested/overlapping roles, direct assignments, expired assignments, account-type mismatch, disabled and uncorrelated accounts, missing desired targets, persisted comparisons and cross-tenant isolation.


## Desired access observed

A separate fulfillment card measures **desired targets observed / all desired targets**, where a target is a unique identity–entitlement–account-type combination. Desired targets are the union of valid role and direct assignments, so overlap counts once. A target is observed if at least one matching active account has the entitlement; additional accounts or multiple granting roles do not inflate the numerator. Missing desired targets remain visible. With no desired targets the card shows **No desired access**, not 100%. Older snapshots lacking these fields show an unavailable state until the next collection. This is evidence that intended access exists, not attribution to a particular provisioning operation or a guarantee of fresh remote state.

## New demo tenants

Explicit demo creation (CLI `--demo` and tenant-manager demo creation) now evaluates the demo's declarative role rules and records 61 daily governance samples spanning 60 days. Earlier samples are deterministic illustrative scenarios with `demoScenario: true`; the final sample is calculated by the same SQL as live collection and exactly matches seeded inventory/assignments. The scenario illustrates declining uncorrelated accounts, improving assignment coverage and improving desired-access fulfillment. Current demo account distributions and request/approval examples remain intact. Temporary retired-account examples and disable/enable transitions supply recorded account-change examples.

The baseline includes a tenant-isolated demo timeline mapping. Only demo creation populates it. The mapping assigns simulated dates to the seed transaction's identity/account events for dashboard activity windows; original append-only audit snapshots, sequences and recording timestamps are never changed. Later real changes use their real recording times. The history explorer continues to show the actual recording times, rather than pretending generated scenario dates are audit evidence. The dashboard labels demo dates and historical samples as simulated. Historical comparison values are illustrative and are not an accounting reconstruction of past tenant inventory.

Both 7-day and 30-day views have immediate historical content, including their preceding comparison periods. Non-demo tenants receive no scenario history or metric samples and keep the normal waiting/collection behavior. Existing demo tenants are not rewritten. Demo population and all generated history share tenant creation's transaction: a failure rolls everything back.

Assignment coverage adds the mutually exclusive `roleExplained` and `directOnly` counts before dividing by observed memberships. The headline, progress bar, historical percentages and comparison all use this combined measure, including for existing snapshots. The role/direct breakdown remains visible. Desired-access fulfillment keeps its separate desired-target denominator.
