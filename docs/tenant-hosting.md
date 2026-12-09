# Production release lines

Tenants use the shared application by default. When an operator enables production
hosting, a tenant administrator can pin a private production tenant to a published
**release line**, then request an upgrade to a newer line later. Identitybox defines
lines, their ordering, publication and support policy. Customers cannot create a
line, choose an image or pin an individual security patch.

Each line shares one PostgreSQL database and an ordinary Docker runtime across
its tenants: one combined API/worker container by default, or a separate pair. Existing tenant context, row-level security and permissions
remain enforced. Separate lines have independent schemas and application images.
Containers use runc; customer JavaScript continues through the shared gVisor
runner. There is no Kubernetes, Redis, replication service or always-running
privileged controller. Database engines, gateway and transform supervisor remain
shared. This is version independence, not separate-host availability.

## Operator setup

The feature remains opt-in and is not enabled by a normal application deployment.
The operator needs Node 22+, Docker and matching PostgreSQL client tools. Runtime
containers have no Docker socket, migration credential or role-management rights.
They use restricted database roles, small connection pools, resource limits and
read-only root filesystems. Review capacity for the combined load on each line;
384 MiB limits per container are defaults, not validated capacity promises.

Copy `deploy/tenants/config.example.json` to a private root-owned path. Configure
runtime environment, routing group, release paths and graceful stop/start commands
for **all** shared API/worker services. Provide `HOSTING_ADMIN_DATABASE_URL` only
to the operator, pointing to the central shared database. All line and staging
databases reside on that PostgreSQL server. Keep the existing encryption and
workload-signing keys consistent; file-based cloud credentials are rejected.

```sh
node deploy/tenants/hosting.mjs init /etc/identitybox-hosting/config.json
```

This revokes PUBLIC CONNECT on the shared database and grants it to the explicit
`sharedDatabaseRoles`; include existing operational roles. It prepares a private
routing file and persistent API environment override. Set
`TENANT_HOSTING_ENABLED=true` in the shared API override after setup. Keep
`TENANT_HOSTING_ROUTES` and `HOSTING_RELEASES_DIR` from `init`. The Scaleway API
service loads that override separately from releases.

Build and register immutable release images using the existing artifact tooling:

```sh
docker build -f deploy/tenants/Dockerfile -t identitybox:2026.11.1 .
node deploy/tenants/hosting.mjs register CONFIG 2026.11.1 2026.11 identitybox:2026.11.1
node deploy/tenants/lines.mjs create CONFIG 2026.11.1 1 'November 2026'
node deploy/tenants/lines.mjs publish CONFIG 2026.11
```

`CONFIG` denotes the absolute private configuration path. `create` provisions an
empty line from the shared database schema, then runs the image's migrations.
For a newer line based on an existing older line, set `templateLine` in the
configuration before `create`. Schema history must be append-only. The numeric
ordering is operator-assigned and unique: customers can only move forward.
Registration alone does not publish a line. `withdraw CONFIG LINE` removes it from
new choices without evicting its existing tenants or stopping patches.

Set `sharedRelease` to the registered image matching the shared installation;
this supplies the source queue format for staging. Publish synchronizes a small
operator-owned catalog to the shared and ready line databases. Runtime roles have
read access through a restricted function and cannot edit the catalog. Support
deadlines and security-only review remain operational responsibilities.

## Tenant requests and routing

The Production dialog shows the selected line, installed patch and published newer
choices. A request requires administrator rights, the tenant's exact name. The server uses the tenant name as its deployment label. This label does not change logos or domains. Requests are
idempotent and live with the tenant's data. They do not run privileged commands.

Caddy forwards to the shared API, which selects a local upstream from an atomic,
operator-managed routing file using the tenant UUID. A line runtime serves all
its own tenants using normal authentication and RLS. Conflicting tenant identifiers
are rejected. Maintenance and unavailable routes return 503, never a fallback to
a different version. Tenant IDs and public URLs stay unchanged. Frontend assets,
including lazy imports, are served from the matching immutable release directory.
Public MCP grants must be disconnected before moving; tenant-scoped MCP remains supported. Creating new forks, changing demo mode and tenant retirement are not exposed from line runtimes and require operator handling. Newly added dedicated/fork managers may need the direct tenant URL because central manager-list synchronization is not implemented. Manager login remains central; destination ownership and enabled login are checked
again when opening a tenant. Routing state contains private management tokens.

## Rehearsal and transfer

Process one request at a time, during approved maintenance:

```sh
node deploy/tenants/lines.mjs rehearse CONFIG TENANT_UUID
node deploy/tenants/lines.mjs move CONFIG TENANT_UUID
```

Both commands accept an optional tenant UUID; otherwise they select the first
queued request in the shared database, then ready lines. The operator controller
uses a global PostgreSQL advisory lock to exclude concurrent create, publish,
transfer and patch operations. Do not run other deployment/schema tools at the
same time. The old dedicated controller is a separate optional operator workflow;
customers now request release-line hosting exclusively.

Rehearsal copies only that tenant into a new private temporary database, applies
the target image's migrations and validates the schema. No API, application
worker, connector or mail service starts in staging. Queue initialization only
creates/migrates queue structures. Active scheduled work prevents copying and
must drain first. Aggregations must finish and clear their staging rows before a
move; those internal globally numbered rows are not merged across databases. Rehearsals may be repeated; each gets a separate staging database.
A successful rehearsal for the exact current target patch is required for `move`.
It does not prove real connector compatibility; operators must validate supported
release behavior separately with external effects disabled.

The final move drains source workers, briefly locks tenant tables to finish
in-flight writes, and fences the selected tenant. It then creates a **fresh**
copy, including pending scheduled jobs, saves a pre-migration backup, and runs the
target migrations. After those jobs are safely retained in staging, they are
removed from the frozen source queue and source workers restart. Shared-source
moves stop the configured shared services; moves from a line pause its worker during the final copy (the whole runtime in
compact mode). In separate mode, other source-line API users remain available except for
brief table-lock contention. This first version does not promise tenant-only or
zero-downtime maintenance.

The migrated tenant is imported transactionally into the destination database.
Tenant/object IDs and history are preserved. Existing tenants are never replaced;
a duplicate tenant, unknown global table, incompatible reference record or schema
history fails closed. Shared migration history is not imported, shared manager
records must match, and first-user demo-publishing authority is not transferred.
Foreign keys and row counts are checked. Audit sequences advance past both databases' existing values so new history cannot collide with imported history. Import takes table locks, so other target
requests can briefly wait; a lock timeout aborts contention rather than waiting
indefinitely. Memory use is bounded by small batches.

Destination data remains fenced until activation. Pending jobs and activation are
committed together; only then can destination workers act. Routing switches to the
healthy destination. Source data stays frozen. The transfer is not a bidirectional
merge: there is one writable home and no automatic code/database downgrade.

## Recovery and archival

Private `stateDir/moves/OPERATION_UUID/state.json` records transfer phases and the
retained staging database. `resume CONFIG OPERATION_UUID` can finish activation
for an already imported tenant, including a crash after activation but before
routing. It does not redo a partial copy. If final staging fails after freezing, the source worker (or configured shared services) deliberately stays stopped so pending jobs cannot exhaust retries; inspect the retained copy and queue before restarting. An interrupted migration, incomplete
import or failed line patch requires operator investigation. Never reopen source
writes without proving destination activity has not occurred. After destination
jobs or external provisioning run, rollback requires deliberate reconciliation.

After verifying destination login, permissions, schedules and integrations:

```sh
node deploy/tenants/lines.mjs archive CONFIG OPERATION_UUID
```

Archive validates destination readiness and the retained backup, then removes
only the frozen source records transactionally. It is idempotent. Archive before
patches that migrate that source database: the migration CLI blocks retained frozen
records. Staging databases and private backups remain available for recovery;
operators can reclaim their disk space after verification using
`lines.mjs cleanup CONFIG OPERATION_UUID`. This removes only the recorded temporary
databases for that completed, archived operation and its rehearsals, without forcing
live connections closed. Private backup files remain for the configured retention
policy. No automatic deletion timer is installed.

Configure encrypted off-host backups for databases, runtime secrets, release
catalog, routing and controller state. Local dumps alone do not protect against
host failure. Backups cannot undo external provisioning actions.

## Patching a release line

Backport and test security/compatible maintenance changes, build a new immutable
image, and register it in the same line. Rehearse required schema migrations on a
restored line database with all external actions disabled before proceeding:

```sh
node deploy/tenants/hosting.mjs register CONFIG 2026.11.2 2026.11 identitybox:2026.11.2
node deploy/tenants/lines.mjs patch CONFIG 2026.11 2026.11.2
```

Patch closes routes for that line, gracefully stops its API/worker, backs up the
whole line database, applies migrations once, reconciles runtime grants and queue
schema, then starts and checks the new containers before reopening routes. All
its tenants receive the patch without individual copying or customer approval.
Other lines keep running. Pending transfers and unarchived source records block
patching. Failed patches stay closed; there is no automatic downgrade after a
migration. If migration and environment preparation completed and only startup or
routing was interrupted, `lines.mjs resume-line CONFIG LINE` validates the schema
and exact containers, waits for readiness, and reopens the line. It refuses an
incomplete migration checkpoint. The catalog tracks the new patch without changing customers' line.
An operator must assess whether a patch is compatible: labels do not prove it.

The shared host, PostgreSQL engine and script supervisor have installation-wide
maintenance. Keep their protocols compatible with every supported release line.

## Validation boundaries

Unit and database tests cover catalog authority, forward-only requests, idempotency,
tenant fencing, batch import collision handling and routing. Docker transfer,
patching, backup restore, browser behavior and actual external provider compatibility
are separate checks. Report those explicitly; build success alone proves none of them.

The opt-in pooled import regression creates two disposable databases and requires
a PostgreSQL administrator plus a built API:

```sh
TEST_HOSTING_ADMIN_DATABASE_URL=postgres://ADMIN@HOST/disposable npm run test:hosting
```

Without that variable, only the operator unit tests run. API database tests use
`TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` as usual.

## Compact runtimes and mode changes

New lines default to `"runtimeMode": "compact"` in the operator configuration.
A compact line runs one ordinary Docker container and one Node.js process for
HTTP and background processing. Both use the same Nest application context,
domain services and tenant database pool. Queue connections still use their
separate restricted role. Background handlers, including scheduled tasks, share
one serial execution lane; durable jobs, retries and tenant authorization remain
unchanged. This reduces duplicated runtime state, but heavy work can still affect
HTTP latency. Customer JavaScript continues to use the external gVisor runner.

Set `"runtimeMode": "separate"` before creating a line to start independent API
and worker containers. Existing line state without a mode remains separate; a
configuration change never silently converts an existing line. The selected
image must contain `apps/api/dist/compact.js` to use compact mode. Old images
must receive a compatible patch before they can switch to compact mode.

Use the operator controller during a maintenance window:

```sh
node deploy/tenants/lines.mjs mode CONFIG LINE compact
node deploy/tenants/lines.mjs mode CONFIG LINE separate
```

The command closes the line's routes, gracefully drains/stops its current
containers, then starts the selected layout using the same image, database,
queue, port and frontend assets. It checks HTTP readiness and a completed
schedule-dispatch job before reopening routes. No schema migration or tenant
copy occurs. Pending transfers and retained frozen source records must be
resolved first. If interruption occurs while stopping/removing containers,
repeat the same `mode` command. If the checkpoint reached `starting`, use
`resume-line`. Routes remain closed on failure; no force-removal is used.

In compact mode a tenant transfer pauses the whole source line process, including
its API, while obtaining the final copy; all tenants on that line experience that
maintenance interval. Separate mode can pause the source worker independently.
Patches preserve the selected mode. Frontend files remain static and require no
additional process. Published empty lines still run a runtime in this version;
lazy activation and sleeping occupied lines are not implemented.

The compact container retains the 384 MiB memory ceiling and 256 MiB Node heap
limit used for individual separate containers. The ceiling is not a promised
working-set size or a capacity guarantee. Load-test imports, job bursts and
concurrent requests before selecting how many lines fit on a host. Retaining
both worker and HTTP credentials in compact mode gives the combined process the
same aggregate privileges as the separate pair; neither receives administrator
credentials or a Docker socket.

## Following and pinning versions

Every shared tenant follows the current production version until it is pinned.
The current version is the highest published line by operator-assigned ordering.
Operators must publish that line only when the matching shared application build
is serving unpinned tenants. New pin requests can select only that current line;
the database enforces this policy even for direct API calls. Previously pinned
tenants can request a newer published version, retaining forward-only upgrades.
A queued request keeps its original target for idempotent retries.

Use calendar versions for customer-facing line labels, such as `2026.11.1` and
`2026.11.2`; patch identifiers remain distinct from the line version. Pinning
keeps the version's feature set while operators apply compatible bug fixes and
security patches. Publishing a catalog entry alone does not update the shared
application or perform a tenant transfer.

## Copies and versions

The workspace header has one **Copies & versions** action. Its **Copy tenant**
section retains tenant copying, sandbox and demo controls; **Version and updates**
shows the current version, pinning requests and forward upgrades. Copying creates
independent tenant contents; pinning controls which product release serves a
tenant. Pending operations disable tab changes and dialog dismissal.

Pinned tenant administrators see an **Update available** badge on the header
button when a newer published line exists. Discovery refreshes every minute and
when the dialog opens or closes. Queued upgrades do not show another upgrade
badge. Discovery failures do not interrupt workspace navigation. This indicator
does not initiate an upgrade or replace operator-managed maintenance.
