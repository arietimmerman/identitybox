# Development and operations

For product orientation and quick start, see the [repository README](../README.md). For environments without Docker, see [cloud development](cloud-development.md).

In VS Code, use **Tasks: Run Build Task** (`Ctrl+Shift+B`) to run **Identitybox: start all** (`npm run dev:all`). For an existing or partial stack, run **Tasks: Run Task → Identitybox: restart all** to stop running workspace services and restart the transform runner, PostgreSQL, migrations, API, frontend, worker and marketing server/watcher. **Identitybox: start all** starts the same complete stack; **Identitybox: stop all** stops it. Database volumes are preserved. Restart/stop support Linux and WSL and require Docker access; they also stop the `identitybox-{api,web,worker}-dev` containers when mounted from this checkout. Workers have up to five minutes to finish active work. Use `npm run dev:restart -- --dry-run` to inspect the stop targets without changing services.

The full-stack command includes marketing; do not also launch the standalone marketing task. Individual service tasks remain available for focused work. Compose honors `COMPOSE_FILE` in `.env`, including ignored local port overrides. If another project owns port 5432, bind Identitybox PostgreSQL to a free loopback port using a Compose `ports: !override` and update both database URLs without changing their roles. Preserve the existing volume and leave the other project running.

Use Node 22 or later. Copy `.env.example` to `.env`, install with `npm ci`, then run `npm run dev`.

Create a tenant and its first user atomically:

```sh
npm run tenant:create -- "Example company" owner@example.com
```

Interactive tenant creation asks whether to populate demo data. For scripts, choose explicitly:

```sh
npm run migration:run
npm run tenant:create -- "Demo company" owner@example.com --demo
npm run tenant:create -- "Empty company" owner@example.com --no-demo
```

Without a flag, non-interactive creation keeps the tenant empty. Demo creation is atomic with the tenant and its administrator. It creates 200 fictional identities, 10 configured Human attributes and three CSV applications: **People HR** (the authoritative identity source), **Workspace** and **Engineering Hub**. Every fictional employee has an HR account; 133 also have Workspace accounts and 66 of those have Engineering Hub accounts (399 employee accounts). Six additional target accounts bring the CSV inventory to 405. Workspace includes a project guest, a training room and a former partner. Engineering Hub includes two automation accounts and a retired runner. All six lack an HR employee ID and remain available for manual correlation. Four are active and two are disabled. Employee start dates are relative to the tenant creation date, with recent hires and longer-serving staff. The simulated dashboard timeline includes changes within the last twelve hours at creation. The dataset includes ten HR attribute source mappings and thirteen target account mappings for create and independent attribute sync (username, display name, email, and all ten identity attributes), correlated accounts, group memberships and successful import history. Demo setup also links the initial administrator to an identity (adding one if needed), creates 20 roles with owners and application authorizations (eight requestable roles and 12 automatically assigned by department or location), and seeds 96 access requests: 32 pending, 32 approved, 16 rejected and 16 cancelled. The initial user has 32 actionable approvals. All 200 employees belong to a reporting hierarchy with a chief executive, eight directors and 64 team managers. Delegated requests cover the requester’s reporting hierarchy. Thirty-two employees have recorded department/location/job changes and 16 have inactive-to-active transitions, visible alongside their account and access history. These are seed-time examples recorded by normal history triggers, not backdated events. A fictional employee login is added to submit demo requests for their team. Completed approvals include real role assignments; seeded notifications stay in-app without sending email. No external credentials or services are required.

Open `http://localhost:5173/<tenant-id>/`. Development also offers a tenant selector at `/` and direct, passwordless login with an existing tenant user's email. Without email delivery configuration, development magic links appear in the API console. Existing tenants need a user provisioned before they can log in.

The app validates the tenant's bearer token from `sessionStorage` against the API before displaying workspace content. Sessions expire after eight hours; logout revokes them. Magic links expire after 15 minutes and can be redeemed once. Database storage contains token hashes. Roles require a valid tenant-bound session, and audit entries identify the authenticated user.

Tenant administration is local to each tenant. The same owner email can be provisioned in multiple tenants, but each has a separate user, permissions and session; an owner session cannot be reused with another tenant header. Ordinary users need an enabled, explicitly linked login and effective platform entitlements. Scoped read permissions do not grant administrative writes. Access request recipients can inspect only their own items; requesters and authorized tenant administrators can inspect the complete request.

API and worker startup reject a `DATABASE_URL` role that can bypass RLS, administer roles, own accessible tenant tables, or access tenant tables without enabled and forced RLS. Apply migrations before startup and keep administrative credentials separate. This check complements tenant-bound authentication, server-side authorization, transaction-local tenant context and composite tenant foreign keys. Run `test/security/tenant-boundaries.integration.test.ts` with disposable test database URLs to verify owners, ordinary users, API guards, RLS reads and request-item privacy.

## Production

Set `NODE_ENV=production` for the API and build the frontend with `npm run build`. Set `APP_ORIGIN` to the public HTTPS origin (no path). For native Scaleway Transactional Email, set `MAIL_MAILER=scaleway`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` and a `SCALEWAY_DSN` (`scaleway+api://PROJECT_ID:API_SECRET_KEY@default?region=fr-par`), using a verified domain and an API-create-only credential. Login links and access notifications share this delivery service. See [email delivery](email.md) for configuration and validation. Delivery failures reject the request; production never prints login links or allows direct login.

Run `npm run migration:run` with administrative database credentials before starting the API. Serve the frontend with an SPA fallback for tenant paths and proxy `/api`, `/mcp` and `/auth` to the API. Production users must enter through `/<tenant-id>/`; there is no production tenant selector. Authentication endpoints have an in-process request limit; deployments with multiple API instances should also enforce a shared limit at the proxy.

## Background worker

Background processing uses pg-boss and PostgreSQL, with no Redis service. `npm run dev` starts a separate worker alongside the API and web app. Production must run `npm run worker` as a supervised process after building and applying migrations; the API alone does not execute background jobs.

The worker drains the transactional identity-refresh, role-assignment, aggregation, provisioning and email outboxes. PostgreSQL preserves pending work across API/worker restarts. pg-boss provides competing-worker claims, exponential retries, durable delayed successors and a once-per-minute recovery schedule. Normal polling is about two seconds. Identity batches retain their lease tokens and heartbeat; role changes retain transactional locks; provisioning retains per-tenant advisory locks. Provisioning retries return queued status immediately. Scheduled runs are published atomically with advancement of their schedule, then executed as separate durable jobs.

Set `WORKER_DATABASE_URL` to a PostgreSQL role that owns the `identitybox_jobs` schema and can execute `claim_due_scheduled_tasks()`. Provision that schema for the role before startup, and grant it execution on that function. For local development the worker falls back to `ADMIN_DATABASE_URL`. The worker also requires `DATABASE_URL` for domain operations through the existing tenant RLS context, plus the same connector encryption key and transform/email configuration as the API. Keep the queue-owner credentials out of the API environment in production. Startup fails visibly when queue initialization fails.

Jobs are delivered at least once: an external connector may have accepted a request before a worker loses its connection, so connector operations must remain safe to reconcile again. Job expiration is recovery, not cancellation of JavaScript or external requests. SIGTERM/SIGINT stops claims and allows up to five minutes to finish active work. Give the process supervisor a longer termination grace period. Custom JavaScript still uses the isolated transform runner.

**Operations → Tasks** exposes aggregation for every configured connector, including the built-in Identitybox application, Entra, SCIM and web services. Run now works without a schedule; configure or pause recurring runs in the same page. CSV tasks offer a file upload (up to 5 MB). Aggregations started here or by schedules are persisted before returning and processed by the worker. The monitor shows queued/running/completed jobs, attempts, counts and errors, with Retry for failed jobs. Imports retry up to three times and recover interrupted workers after a two-hour lease. Replacement uploads supersede failed imports so an old retry cannot overwrite newer input. Uploaded CSV content is excluded from audit history and cleared after success or replacement. Apply migrations before starting the updated worker.

Queue metadata and failed jobs are in `identitybox_jobs`; domain outcomes remain in the existing task/provisioning history. On worker startup, recurring polling queues are configured so pg-boss maintenance can remove newly enqueued jobs 24 hours after completion or terminal failure. Jobs queued before the upgrade keep their original cleanup interval. Scheduled task executions use their own queue settings. Review exhausted failures and logs before replaying external operations. Legacy application import endpoints and single-identity preview/refresh retain their existing request/response behavior; Tasks aggregation, bulk calculations and scheduled work use the worker.

## Tests

API server errors are written to `logs/api-errors.log` as JSON lines with timestamps and stack traces, and also printed to stderr. HTTP 5xx responses include an `X-Request-Id` header for finding the corresponding entry. Set `API_ERROR_LOG_FILE` to override the file location. Restart the API to load logging changes. See [agent log-checking instructions](../AGENTS.md) for troubleshooting commands and log-handling details.

Run `npm test` with `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` pointing to a disposable PostgreSQL database initialized with `database/init.sql`. The integration test applies migrations and creates test tenants. It covers tenant creation, authentication, cross-tenant rejection, expiry, single-use magic links, logout, audit identity, and disabled development endpoints in production. Without test database configuration the integration test is skipped.

## Identity governance model

The [core model and design rationale](identity-governance-model.md) describe identities, application accounts, authorizations, composable roles, intended assignments and observed access. TypeORM entities and the fresh-install baseline enforce tenant isolation, audit history and relationship integrity. The original model document records the foundation iteration; current governance screens, workflows and provisioning are described in the feature guides below.

## Application onboarding

Tenant administrators can open **Applications** to onboard CSV or Microsoft Entra ID sources, aggregate accounts/groups and inspect source attributes. **Identity configuration** manages identity types (Human exists by default), type-specific attributes, and application-to-identity mapping/transforms. Types such as non-human or contingent worker can be added without code changes.

Initialize an empty database with `npm run migration:run`. Existing schemas require explicit recreation; see [supported schema and scale](simplification-and-scale.md). See [application onboarding and identity configuration](application-onboarding.md) for connector settings, Entra permissions and encryption setup, APIs and current limits.

## Attribute transforms

Attribute sources support ordered built-in transforms, named inputs, and draft testing with per-step previews. Custom JavaScript runs through a separate gVisor sandbox service with a two-second execution limit. Start it for local/test use with `npm run dev:runner`; this builds a small sandbox image, starts the runner, and generates a local token in `.env`. Docker must have gVisor `runsc` installed. `npm run dev` starts the API and web app once the runner is configured. See [transform configuration and runner setup](transforms.md).

## Identity refresh tasks

Creating a refresh task queues the entire run. The separate background worker automatically processes all batches, including scheduled refreshes; the Tasks page polls progress every three seconds and can be closed without stopping a run. The existing `/refresh-tasks/:id/run` endpoint returns the current task state without holding the HTTP request open.

Each identity first receives its configured application-to-identity mappings and their transforms, then the refresh-plan rules run against those updated values. Source mappings also run when no refresh plan is configured. Each batch loads the current mappings for that identity type; mappings with no linked source account leave existing values unchanged.

Run `npm run migration:run` before starting an upgraded API. The worker keeps at most two batches of 50 identities per worker process, uses indexed cursor paging with one lookahead row, and sends each JavaScript mapping or refresh-plan stage as one sandbox request for the resident identities. Built-in stages run locally. Requests split further to fit the 256 KiB input/output limits. Rules remain ordered for each identity. Identity writes and provisioning inserts are batched and committed with progress in one transaction. Only accounts referenced by the mappings or plan are loaded, selecting the lowest account UUID when a source has multiple accounts for an identity.

Runner HTTP 429 responses pause and retry the affected transform with bounded backoff through the runner's minute-long rate window, keeping successful results already computed in the batch. HTTP 503 responses receive two short retries. Invalid scripts and data are not retried. Persistent failures stop the task and display the client-safe cause, rather than advising a plan change for an infrastructure outage. Custom-script throughput remains subject to the runner's rate limit, counted per sandbox batch rather than per identity. For one JavaScript mapping and 1,000 identities, a 50-identity batch typically needs 20 sandbox launches instead of 1,000.

The queue lives in PostgreSQL. Workers claim batches with `SKIP LOCKED`, renew leases every 30 seconds, and reclaim interrupted batches after a five-minute lease expires. Lease tokens prevent replaced workers from committing stale results. Completed batches remain committed if a later batch fails; failed tasks stop and display an error. After correcting the plan or data, start a new task.


## Access removal and fulfillment

Users can request removal of direct assignments through **Request access → Remove access**. Removal workflows are configured independently from grant workflows and preserve access supplied by other valid grants. **Access fulfillment** tracks connector execution, manual owner tasks, account selection and source verification separately from approval. Run `npm run migration:run` before upgrading. See [access removal](access-removal.md) and [fulfillment](provisioning.md).

## Role assignment updates

The role catalog counts distinct identities with current stored role assignments, including automatic rules and approved access requests. Expired and revoked assignments are excluded. Reading or refreshing the catalog never evaluates assignment rules.

Run `npm run migration:run` before starting the updated API. Rule changes and identity changes queue durable, tenant-scoped role evaluation work; unrelated role edits and unchanged identity writes do not. The pg-boss background worker checks for pending work about every two seconds, coalesces pending changes per role, and commits assignment changes and job completion together. Failed evaluations preserve existing assignments and retry after one minute; details are logged in `logs/api-errors.log`, with retry state in `role_assignment_tasks`. Only changed memberships queue provisioning. Manual grants remain independent of automatic rules. Use **Refresh counts** to read the latest completed assignments.

## Platform permissions

Identitybox is a built-in application with the trusted **Platform** connector. Its entitlements appear in the regular entitlement catalog and can be assigned directly to identities or included in ordinary business/technical roles, including nested and rule-assigned roles. Access requests, approval workflows, certification campaigns, durable provisioning and fulfillment verification use the same flows as other applications. Configure approval workflows and reviewers for platform access, especially the privileged administrator entitlement.

The built-in entitlements provide self-service login, platform administration and read access to applications, identities, roles and workgroups. Any provisioned platform entitlement permits login; the self-service entitlement adds no administrative or object-reading authority. Create object- or tag-scoped read entitlements under **Platform permissions → Scoped permissions**, then assign them through the catalog or regular roles. Reads expose summaries only; configuration, raw account data, identity attributes and administrative mutations still require platform administration. Permissions combine additively and are evaluated from current target memberships on each request.

The platform connector requires no credentials or customer scripts. A platform assignment causes the existing PostgreSQL worker to provision a login account explicitly linked to the governed identity and apply its intended entitlements. An identity refresh alone does not create a login without a platform assignment. Core identity email supplies the login name. Disabling an identity immediately rejects its sessions; disabling an account, changing its email/link, or removing its last platform permission invalidates its sessions. Connector membership read-back provides fulfillment evidence independently of the intended assignments and local provisioning bookkeeping. Normal platform reconciliation also reads its actual local target, repairs missing desired memberships even when an earlier write was recorded, and updates observed account memberships and verification timestamps.

Tenant creation bootstraps the platform application, explicit login identity, account and administrator entitlement transactionally. Bootstrap requires an explicit administrator user ID; it does not correlate by email or convert internal roles. Provisioning uses explicit identity IDs and rejects email collisions with another identity.

The platform application's connection, object types, active status and automatic identity linkage are system-owned. Ownership and presentation can be edited normally. At least one active administrator must remain; database checks serialize administrator changes and reject revocation, account disabling or identity disabling that would remove the last administrator. A blocked removal remains a failed provisioning operation for review and retry after another administrator is provisioned. Runtime authorization comes exclusively from provisioned platform entitlements.

`platform_permissions` defines the capability and immutable scope of each platform entitlement; `platform_memberships` records effective target grants. Both use tenant RLS and audit attribution. Intended access remains in ordinary role/entitlement assignments; observed access remains in accounts and account entitlements. Object tags remain reusable and administrator-managed. Tags and objects referenced by scoped permissions are retained by foreign keys. Platform access uses ordinary governance assignments; the retired internal-role/grant tables and endpoints are removed.

Administrators can choose **Tag objects** on the Identities, Accounts and Applications listing pages to reveal selection controls, then select objects and choose **Manage tags**. **Done tagging** hides the controls and clears the selection. On detail pages, the **Tags** button opens current tags and editing controls in a dialog. Select-all applies only to the current page (at most 100 objects). Add and remove operations preserve other tags, are atomic and safe to repeat, and retain audit attribution. Tag lookup and application directory search/paging run on the server.

Use **Platform permissions → Tags** to create reusable tags such as `region:emea` and `team:finance`; keep names consistent and avoid sensitive personal data. Each tag shows object and permission usage and provides **Create permission** to preselect it in the scoped-permission editor. Assign the resulting entitlement through the Identitybox catalog or a regular role and monitor provisioning in Tasks. The tag editor previews active scoped permissions before applying a change. Tags alone grant no access; changing a tag immediately changes the scope of existing effective permissions, and independent grants may still allow access. Tags do not inherit between applications, accounts and identities. Account-scoped read permissions expose only account ID, username and status in the shared directory. Apply migrations before using account tags.

The **Platform permissions** page links to the application, catalog, roles and reviews and provides focused scoped-permission/tag configuration with server-side search and pagination. APIs remain discoverable custom SCIM resources; `/auth/session` reports current effective permissions for navigation while the server independently enforces authorization.

Verification: `apps/api/test/applications/platform-connector.test.ts` and `apps/api/test/internal-access/internal-access.test.ts` cover fresh bootstrap, regular-role provisioning, scoped reads, membership verification, session rejection, tenant isolation, audit attribution and concurrent administrator protection. Set `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` to disposable PostgreSQL to run their integration checks.

## Access certification

**My work → Access reviews** provides administrator-created campaigns, manager or
application-owner reviews, immutable decision evidence, and revocations tracked
through existing fulfillment and source verification. Run migrations and restart
the API and worker before using it. See [access certification](access-certification.md)
for scope, permissions, reminders, APIs, and validation.

## JSON management API

All management traffic uses native JSON at `/api/v1`. See [Management API](api.md) for canonical operations, discovery, concurrency and examples. Apply migrations and deploy the matching frontend/backend together. Authentication stays under `/auth`.

## Backend structure

See the [backend map and development guide](../apps/api/README.md) for domain folders, HTTP and worker composition, file conventions, and targeted tests. Backend-specific agent guidance lives in [apps/api/AGENTS.md](../apps/api/AGENTS.md).

### Tenant identity providers

Tenant administrators can configure login under **Administration → Configuration → Identity providers**. Each tenant has its own providers and redirect URI. OpenID Connect over OAuth 2.0 authorization code with PKCE is supported; a provider must issue signed ID tokens and publish discovery metadata.

Set `APP_ORIGIN` to the public HTTPS origin and `OIDC_ENCRYPTION_KEY` to a persistent base64-encoded 32-byte key before storing client secrets. Keep the key stable across API instances and restarts. The settings screen shows the exact redirect URI to register as a **Web** application redirect URI.

- **Microsoft Entra ID:** register a web application in the organization's directory. Select the Entra preset, enter `https://login.microsoftonline.com/<directory-tenant-UUID>/v2.0`, the application client ID, and the client secret **value**. Use client secret in request body (`client_secret_post`). Use the directory-specific issuer rather than `common` or `organizations`. See [Microsoft's OIDC documentation](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc).
- **Okta:** create an OIDC Web Application with Authorization Code enabled and assign the relevant users/groups. Select the Okta preset, enter the exact issuer (for example `https://your-org.okta.com`, or a configured authorization server such as `https://your-org.okta.com/oauth2/default`), client ID and secret. Use HTTP Basic client authentication (`client_secret_basic`). See [Okta's setup guide](https://developer.okta.com/docs/guides/implement-grant-type/main/).
- **Other providers:** enter their exact issuer and select a supported client authentication method under Advanced connection settings. Scopes must include `openid`.

Saving an enabled provider validates discovery and the selected authentication method. Its login button appears on this tenant's login page. Existing users can log in with a magic link, then connect their provider account under **My work → Login & security**. Accounts are bound by issuer and subject. Enabling **Allow onboarded identities to sign in with verified email** permits first login only when the provider explicitly verifies the email and it matches exactly one active identity with enabled login access. It does not create arbitrary users or grant administrator privileges. Providers without verified-email claims require explicit linking after magic-link login. Magic links remain available for recovery.

The OIDC integration test uses a local signed-token provider and disposable PostgreSQL, covering Entra/Okta authentication methods, account linking, new-user privileges, replay protection and tenant isolation. Run it with `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` set: `npm run test -w @identitybox/api -- test/authentication/oidc.integration.test.ts`. For local provider development only, `OIDC_ALLOW_LOCALHOST=true` additionally requires `NODE_ENV=development`; production providers require public HTTPS endpoints.

The [MCP bridge](mcp.md) exposes the full management API through authenticated Streamable HTTP at `/mcp`, with live discovery and the same tenant permissions.

Connector credentials can also reference Azure Key Vault, AWS Secrets Manager or Google Secret Manager.
See [external credentials](external-credentials.md) for tenant allowlists and runtime authentication.


Demo tenants include a labeled 60-day dashboard scenario and an initial metric sample computed from their seeded access. See [administration dashboard](administration-dashboard.md) for desired-access coverage, historical simulation boundaries, and required migrations. This applies to newly created demos only.

New demo tenants also contain eight departmental access-steward workgroups with five
members each, plus three role-assignment review campaigns: a draft quarterly review,
an active project review with two retained decisions and pending items for the demo
administrator, and a completed review with all sampled access retained. Campaigns
use separate employee samples and real assignment snapshots through the certification
service. The administrator is assigned as an independent reviewer through the normal
reassignment flow; decisions use normal authorization and version checks. Seeded
review notifications remain in-app and are excluded from email delivery. This data is
created atomically with the tenant; existing tenants and non-demo creation are unchanged.

## Canonical policy sandbox

The fresh-install baseline is intentionally breaking. Start API, web and worker from the same revision. Earlier schemas are refused without changes. See [supported schema and scale](simplification-and-scale.md).

For a disposable sandbox, identify its database/container explicitly before any
reset. Prefer creating a separate empty database, bootstrap the restricted
`identitybox_app` role using `database/init.sql` when the instance is new, set the
administrative and application URLs to that database, run `npm run migration:run`,
and recreate a demo tenant using `npm run tenant:create -- "Demo company" owner@example.com --demo`.
Keep the old database until verification is complete. Never run a blanket volume
removal or reset against an unidentified connection. Do not use administrative
credentials for application queries. See [cloud development](cloud-development.md)
for native PostgreSQL setup and isolated test database configuration.

Validate fresh tenant/platform creation, explicit lifecycle queueing and policy
editors before starting normal sandbox work. Run `npm test` with disposable
`TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL`; isolated JavaScript requires its
separate gVisor runtime. Configuration changes retain normal RLS, auditing, version
checks and durable queue behavior.

## Fast routine validation

Use `npm test` for routine commits, pushes and releases, targeting under one minute.
It runs service-independent API, web, transform-runner and hosting tests and explicitly
removes database, live gVisor and scale opt-ins from child environments. API tests
use cached TypeScript emission and four isolated test processes; use `npm run build`
when type checking is needed. Focused API commands still honor database environment
variables, so relevant integration coverage can be run separately.

Reserve `npm run test:full` for migrations, tenant isolation changes, broad regressions
or an explicit extended check. It enables `TEST_SCALE=1` for the million-entitlement
catalog test and serial API execution, honoring configured disposable PostgreSQL
and gVisor prerequisites. Missing prerequisites still produce skips. Benchmarks in
`apps/api/scripts/benchmark-*` remain manual; never run them for routine commits.
The streaming backpressure unit test advertises a million-item source but consumes
only its first 1,000 items and remains in quick coverage.
