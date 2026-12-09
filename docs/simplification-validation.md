# Simplification validation

Validated locally on 2026-10-31 with Node 22.23.4 and disposable PostgreSQL 17.11. Existing development and production databases were not migrated or deleted. No deployment was performed.

## Acceptance checks

| Check | Result |
| --- | --- |
| Root `npm run build` | Passed. Vite retains its large-bundle warning. |
| Root `npm test`: API | 419 passed, 0 failed, 0 skipped, with separate administrative and restricted application database roles. |
| Root `npm test`: transform runner | 19 passed, 0 failed, 0 skipped, including real gVisor execution. |
| Root `npm test`: frontend | 154 passed, 0 failed, 0 skipped. |
| API and frontend formatting | Passed. |
| `git diff --check` | Passed. |
| Browser | Chromium: create role, save identity-type settings, create CSV application, queue upload, complete import through the rebuilt worker, inspect successful Tasks results, select report columns and run search. No page errors observed. |
| Live external services | Not exercised: connectors use fixture transports in automated tests; no live email delivery, provider OAuth or customer connector credentials were used. |

The database coverage includes fresh initialization and repeat migration execution, safe refusal of existing schemas, tenant/demo creation, RLS and audit attribution, explicit target references, assignment-link integrity, overlapping grants, approval/removal, certification and provisioning verification. Focused final checks additionally cover canonical catalog joins, interrupted downloads, configuration changes during download, closed-generation rejection and persisted staging counts.

The bounded-stream tests prove backpressure: reading one batch from a million-record producer consumes only 1,000 records and closes the producer when the consumer stops. Large records flush at the byte target. Staging integration exercises cross-batch duplicates, invalid references, atomic rollback and replacement generations. Role workers skip a tenant with a conflicting governance lock; aggregation has two bounded tenant lanes.

## Inventory workload

### Throughput follow-up (2026-11-01)

Inventory audit capture now writes revision records, object indexes and subject links
in sets through statement transition tables. A short before/after check inserted
10,000 entitlements into the same populated synthetic database with RLS, constraints
and audit capture enabled. Both transactions were rolled back:

| Check | Original row audit | Batched audit |
| --- | --- | --- |
| Complete insert | 11,736.674 ms | 7,675.084 ms |
| Audit trigger | 9,722.985 ms (10,000 calls) | 5,668.863 ms (one call) |

This is 34.6% less elapsed time (1.53 times the throughput), not a measured
million-record publication result. The larger rerun and full suite were stopped
at the user's request to wrap up. Seven focused database/history tests passed with
no skips, including bulk revision chains, relationship references, rollback,
attribution, tenant isolation, atomic publication and fresh initialization.
Root build, API formatting and diff checks passed. The earlier complete-suite and
million-record results below predate this optimization.

### Original full-scale measurement

The synthetic workload uses 100,000 identities, 100,000 accounts, 1,000,000 entitlements and 1,000,000 observed memberships, with RLS and audit capture enabled. It measures staging, publication and bounded account reads; it does not include a real provider download, customer JavaScript or authoritative identity mapping. The local database shared the host with acceptance tests during part of the run, so these measurements are development evidence, not a production throughput guarantee.

An initial publication attempt exposed poor join planning against newly inserted live rows. That attempt was cancelled and rolled back; the source generation remained staged. Publication now materializes application-scoped key tables and analyzes them before resolving memberships. The rerun reused the synthetic tenant's 100,000 identities and started a new staging generation.

While that publication was inserting entitlements, a second tenant acquired its governance lock and committed a new role in **37.9 ms** on the same PostgreSQL database. The shared/exclusive lock integration test separately verifies exclusion within a tenant and independent acquisition across tenants.

The exact production staged-account read (keyset cursor, 1,000-row cap and cumulative 4 MiB target) returned **1,000 rows in 2.154 ms**, using `aggregation_stage_page`. Its execution plan bounded the window calculation to the indexed 1,000-row page. A separate restricted-role transaction during publication saw **zero live accounts, entitlements and memberships** for the benchmark application, even after their inserts had executed inside the uncommitted publication transaction.

The completed run and independent restricted-role count verification confirmed all 100,000 identities, 100,000 accounts, 1,000,000 entitlements and 1,000,000 memberships. Measurements and query plans are saved in [the benchmark artifact](benchmarks/inventory-overhaul.json).

| Measurement | Result |
| --- | --- |
| Stage 2.1 million inventory records | 113.8 seconds; approximately 18,452 records/second |
| Atomic publication | 2,557.4 seconds (42.6 minutes); approximately 821 records/second |
| Total staging, publication and bounded read workload | 2,672.3 seconds (44.5 minutes) |
| Peak standalone inventory-process RSS | 179.5 MiB |
| Sampled RSS from 201,000 to 901,000 entitlements | 160.4–161.4 MiB |
| Sampled heap across staging | 44.2–58.2 MiB |

Memory samples show no inventory-proportional buffering in this workload. These are standalone harness measurements, not full Nest worker memory measurements. Publication remains slow at this scale; bounded memory and independent tenant progress do not establish acceptable production import latency. Further profiling of publication writes, indexes and audit capture is warranted before setting a production throughput target. Audit and governance guarantees remain enabled.

The publication backend was sampled every ten seconds starting partway through the run: 144 samples executing, nine waiting for I/O and two waiting for PostgreSQL lightweight locks. No heavyweight/advisory lock waits were sampled; this does not exclude short waits between samples. The artifact records the sampling window and event counts. Persisted staging-progress metadata received additional focused and full-suite coverage after the benchmark started; its overhead is not included in this timing.
