# Application purpose and goals

Identitybox is a multi-tenant identity governance and administration (IGA) application. It brings together identities, accounts and entitlements from connected applications so organizations can understand who has access, request and approve changes, provision access, and review it. The goal is mature enterprise governance with approachable configuration and efficient operation at large tenant sizes.

Core concepts: an identity is a governed person or other subject; an account belongs to an application and may be correlated to an identity; an authorization is an application entitlement. Roles bundle entitlements and other roles, with manual or rule-based assignments. Keep intended access, observed account memberships, approval decisions and actual provisioning outcomes distinct. Login users and internal permissions are separate from governed identities and business roles.

The product includes application onboarding/aggregation, identity types and attribute transforms, correlation, role management, access requests and workflows, provisioning/fulfillment, access certification, reports, workgroups, notifications and scheduled tasks. Connectors include CSV, Microsoft Entra ID, SCIM and configurable web services. Consult implementation and feature docs for supported behavior; older foundation documents contain historical scope limitations.

# Agent orientation and cloud workspaces

- Read `docs/product.md` for product vocabulary and workflows, then `docs/README.md` for the relevant domain guide. The root README is the quick start; `docs/development.md` holds detailed operations. Historical model documents describe earlier iterations, not current feature limits.
- For a fresh hosted checkout use Node 22 and `npm run setup:agent`. This installs locked dependencies and creates `.env` only when missing. It does not start services or require Docker. See `docs/cloud-development.md` for environment settings and native PostgreSQL setup.
- With an existing PostgreSQL service, configure separate administrative/application URLs, run migrations, then `npm run dev:services` to start API/web/worker without Docker. Do not use the privileged database role for application queries.
- Without PostgreSQL, build and run service-independent tests; report database skips. Without gVisor, report live isolation checks as unavailable and retain the real isolation boundary. Do not replace it with in-process execution to make a cloud task pass.
- Before editing, inspect the working tree and preserve unrelated changes. Update the relevant feature documentation with behavior changes. Report exact validation performed, skipped prerequisites and failures; setup completion is not runtime verification.

# Repository and runtime

- npm workspaces, Node 22+, TypeScript. `apps/web` is the Vue 3/Vite frontend; the shell and navigation live in `apps/web/src/app`, domain screens and editors in `src/features`, and reusable components, API transport and styles in `src/shared`. Read `apps/web/AGENTS.md` and `apps/web/README.md` for frontend navigation and conventions.
- `apps/api` is the NestJS/TypeORM backend. `src/app.module.ts` composes the HTTP modules; domains live in `src/modules`, HTTP adapters in `src/interfaces`, shared infrastructure in `src/platform`, connectors in `src/modules/applications/connectors`, and migrations in `src/platform/database/migrations`. Tests mirror domains under `test`. Read `apps/api/README.md` and `apps/api/AGENTS.md` for navigation and backend conventions.
- PostgreSQL stores domain data and the pg-boss queue. `src/worker.ts` runs background processing separately from the API. Preserve tenant isolation through `TenantContext`, transaction-local tenant/actor settings and database row-level security; preserve audit attribution and server-side permission checks.
- `apps/transform-runner` executes customer JavaScript in isolated gVisor containers. API/worker code calls it for custom transforms and rules; it is a separate runtime dependency.
- `docs/` contains domain and feature designs; `README.md` covers setup and operations. `database/init.sql` bootstraps PostgreSQL; `compose.yaml`, `compose.transforms.yaml`, `scripts/` and `.vscode/tasks.json` support local services.
- Local startup: configure `.env` from `.env.example`, then `npm ci` and `npm run dev` (database, migrations, API, web and worker). Configure/start isolation with `npm run dev:runner`. `npm run tenant:create -- "Demo company" owner@example.com --demo` creates a populated demo tenant.
- Before every push, run the full root `npm test` suite locally against the changes being pushed, fix failures, and report any database or external-runtime skips. GitHub Actions deployment intentionally does not run `npm test`; do not defer test execution to deployment.
- Validate with `npm run build` and relevant tests. `npm test` runs API, transform-runner and frontend tests; database integration tests require disposable PostgreSQL configured through `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL`. Report skipped tests explicitly.

# Working conventions

- Keep configuration screens uncluttered: use standard UI framework components, tabs, focused sections and overlays; prefer visual editors and attribute pickers over JSON inputs. Clearly separate end-user tasks from administration.
- Design for 100,000 identities and 1,000,000 entitlements: use server-side search, filters and pagination, including member lists and selectors. Where ownership supports both, select identities and workgroups in one searchable overlay.
- Run identity refresh, role matching and provisioning through durable PostgreSQL-backed background jobs; avoid Redis. Process all batches with bounded memory, batch JavaScript evaluation, and persist membership/counts rather than recalculating on page views.
- Keep customer JavaScript isolated with enforced execution limits. Support efficient tenant-scoped execution; never substitute in-process execution for isolation.
- Make transforms consistent across identity mappings and provisioning: allow no explicit source and expose identity attributes by their existing identifiers without requiring input aliases. Preview using a selected identity.
- Support ordered fallback correlation rules and manual account correlation; make uncorrelated accounts and existing identity links easy to find.
- Treat Tasks as the place to run, schedule and monitor jobs. Keep identity refresh separate from account aggregation, and expose per-identity refresh and provisioning history.
- When asked to restore development services, inspect the VS Code tasks, apply migrations, start the frontend, API and required workers/transform runner, and verify availability. Report actual checks and blockers; a successful build alone does not establish runtime health.

# Checking application errors

- The API appends server errors (HTTP 5xx), startup failures and uncaught exceptions to `logs/api-errors.log` at the repository root. Entries are JSON lines with UTC timestamp, message and stack trace. HTTP errors include method, route template, status, authenticated user ID when available, and request ID. The same entries appear on stderr.
- `API_ERROR_LOG_FILE` overrides the destination. Check whether this variable is configured if the default file is absent. A relative override is relative to the API process working directory (`apps/api` under npm workspace scripts).
- After a user reproduces a problem, inspect recent entries with `tail -n 100 logs/api-errors.log`; search with `rg -n 'http.error|startup.error|process.uncaughtException' logs/api-errors.log`. To follow new errors use `tail -F logs/api-errors.log` in a terminal. Do not leave a blocking follow command running during agent work.
- The response header `X-Request-Id` on HTTP 5xx responses identifies the matching log entry. Use timestamps and request IDs to distinguish new reproductions from older errors. Stack traces point to API code; inspect the source and reproduce with a focused test before fixing it.
- Restart an already-running API after logging changes (or let the development watcher reload). Logs are append-only and survive restarts. A file is created on the first error; absence alone does not prove the API is running. Check API terminal output for startup, permissions or database connection failures.
- Do not commit logs or paste credentials or personal data from exception messages into responses. Request bodies, cookies, authorization headers, query strings and database parameters are deliberately not serialized. Error messages may still contain sensitive values; keep logs local and redact before sharing.
- Expected HTTP 4xx validation/authentication failures are not error-log entries. Browser-only errors and transform-runner service failures also require inspecting the browser console or runner service output respectively. API 5xx responses from runner failures are recorded here.
- Tests may override `API_ERROR_LOG_FILE` with a temporary path to avoid mixing intentional failures into manual-testing logs. For long-running deployments, configure external log rotation/retention; this file is not automatically rotated.

# Marketing releases and screenshots

- Marketing development uses `npm run dev --prefix marketing`: initial Eleventy build, automatic rebuild watcher and Node server on port 3090. The **Identitybox: marketing** VS Code task starts it on folder open. Install root and marketing dependencies first. When restoring services, ensure the marketing watcher runs too; follow `marketing/AGENTS.md`.

- Customer-visible product changes must include customer-facing release notes in `marketing/releases/`; follow [marketing/AGENTS.md](marketing/AGENTS.md). Explain the user outcome and relevant limitations, verify claims against the implementation, and keep internal-only changes out of public announcements.
- Use explicit calendar versions `YYYY.MM.DD.N` for individual news messages: start N at 1 each day and increment for each new message on that date. Never reuse a version. Keep published versions stable; do not imply a release is deployed merely because its code or news was committed.
- Product screenshots must use an authenticated synthetic person: **John Doe (`johndoe@example.com`)**. Populate the feature being shown with meaningful synthetic examples, including linked credential providers and secret aliases where applicable. Never capture anonymous, empty, sensitive or broken screens as feature evidence.
- Use the isolated local capture workflow documented in `marketing/AGENTS.md`. Do not alter real tenants or connect real secrets for marketing assets.
