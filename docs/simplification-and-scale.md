# Supported schema and bounded inventory processing

Identitybox supports one fresh-install schema and canonical configuration format. Run `npm run migration:run` against an empty database with the restricted application role from `database/init.sql`. Repeating initialization is a no-op. A database containing an earlier Identitybox schema is rejected with an explicit recreation requirement; initialization never drops or converts existing data. Create a separate database, verify it, and deliberately switch API, worker and frontend together. This change must not be deployed automatically to an existing installation.

The baseline contains constraints, indexes, RLS, audit routing and system lookup rows. Tenant/platform bootstrap is transactional and names the initial administrator user explicitly. Login identity links are explicit; email matching and the stored administrator flag are gone. Authorization depends on provisioned platform entitlements. Demo population remains separate from schema initialization.

## Canonical contracts

Role assignment rules are reporting filters or isolated JavaScript. Attribute-rule conversion, historical report URL upgrades and old aggregation presentation are removed. Connector paths use the existing escaped path format, with no literal-key preference. Transforms reject unsupported fields. Provisioning requires an explicit origin. Email delivery is explicitly `disabled` or `scaleway`; webhook delivery and implicit provider detection are unsupported.

Live request, workflow-binding and certification targets store one of `target_role_id` and `target_authorization_id`, enforced by exactly-one checks and tenant-scoped foreign keys. The browser/API use the shared discriminated `AccessTarget` contract. Request items link to specific role or entitlement assignments through `request_item_role_assignments` and `request_item_authorization_assignments`. Composite foreign keys enforce the same tenant, identity and target. Links are immutable and audited; independent grants remain distinct. Variable attributes, connector configuration and immutable review evidence remain JSON.

Filter/report definitions and role rules are browser-safe shared contracts. Attribute-sync configuration, provisioning configuration, approval queries, inventory staging and inventory publication have focused modules. The application, identity-type, role-general and report-column editors own their respective form sections while reusing the shared selectors and filter controls. HTTP and MCP still use the same authorized operation handlers.

## Inventory processing

All public aggregation entry points queue a durable task. A connector emits asynchronous batches; no caller collects the remote inventory. Batches contain at most 1,000 rows per collection. Small producer emissions coalesce with a 4 MiB target, while individual provider responses retain byte limits. CSV uploads retain their fixed 5 MiB input limit and are staged in bounded batches. Schema sampling is separate and bounded per account type.

Each run is a staging generation. `aggregation_stage` stores tenant/run-scoped rows, with unique source keys across the entire generation. The run belongs to one tenant/application. Downloads write staging only. Publication validates all cross-batch references, inferred types and source aliases before changing live tables. Publication holds the application row lock, checks the configuration version and task claim, and commits accounts, entitlements, observed memberships, derived identity work and success status atomically. Failed downloads or publication rollbacks cannot retire accounts or remove observed access.

Retries start a new generation. The durable aggregation worker recovers expired claims and deletes abandoned staging rows in bounded maintenance batches. The worker processes at most two tenants concurrently; role workers skip tenants holding a conflicting governance lock. It retains a session lock during execution, so another worker cannot reclaim a live task. The claim lease is two hours; remote reads have a one-hour ceiling and publication statements have a 30-minute ceiling. Provider-specific response, paging and isolated-script limits remain enforced. Staged account processing uses keyset pages of at most 1,000 records and a 4 MiB target. Correlation returns at most one aggregate candidate row per lookup key and preserves ordered fallback and ambiguity handling. Role matching reads 100 identities at a time and evaluates JavaScript in isolated batches.

## Governance concurrency

Governance uses transaction advisory locks keyed by tenant. Writers acquire exclusive locks before affected reads; certification capture uses a shared lock. Database write triggers use the same key to protect direct mutation paths. Role hierarchy validation no longer takes global table locks. Different tenants can proceed independently. RLS, audit attribution, eligibility, approval, assignment validity and last-administrator checks remain separate security boundaries.

## Validation and benchmarking

Run `npm run build` and full `npm test`, with separate `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` for a disposable PostgreSQL database. The staging integration test covers duplicates across batches, reference failures, bounded reads, rollback, replacement generations and lock compatibility across tenants. Fresh-baseline tests create isolated databases and verify repeat initialization and safe existing-schema refusal.

For the opt-in scale workload, run from `apps/api`:

```sh
BENCHMARK_ADMIN_DATABASE_URL=... BENCHMARK_DATABASE_URL=... \
  node --require ts-node/register scripts/benchmark-inventory.ts
```

Use only a disposable database: this creates 100,000 identities/accounts, 1,000,000 entitlements and 1,000,000 observed memberships, with audit and RLS enabled. It records stage/publication duration, sampled worker memory, a staging query plan and a lock snapshot in `/tmp/identitybox-inventory-benchmark.json` (override with `BENCHMARK_RESULT`). It does not benchmark a live provider, browser, network latency or isolated customer scripts. Report those checks separately.

See [validation results](simplification-validation.md) for the executed acceptance checks and synthetic-workload evidence.
