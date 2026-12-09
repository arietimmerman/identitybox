# Cloud development and agent setup

Identitybox can be built and its service-independent tests run in a Node workspace. A working application additionally needs PostgreSQL, an API process, a frontend process and a worker. Customer JavaScript requires the separate gVisor transform runner. Choose the capability level your task needs.

| Task | Required environment |
| --- | --- |
| Documentation, builds, frontend tests, most unit/contract tests | Node.js 22+, npm and installed dependencies |
| Browser workflows, CSV demo, database integration tests | Above plus PostgreSQL; API/web/worker for browser workflows |
| Custom JavaScript and live isolation checks | Above plus Docker with gVisor `runsc`, sandbox image and runner |
| Live Entra/SCIM/web-service behavior | Appropriate reachable test provider and disposable credentials |

## Configure a hosted agent

From the checked-out repository root, use this setup command:

```sh
npm run setup:agent
```

Select Node 22 (also recorded in `.nvmrc`). The setup script runs `npm ci --include=dev`, preserves an existing `.env`, and otherwise copies the development template. It exits without starting services, creating tenants or migrating databases. No production credentials are needed. It can also be run as a maintenance command after a cached environment checks out a changed lockfile, while services are stopped.

Allow npm registry access during dependency installation. Native tools such as PostgreSQL must be installed in the environment image or through its package manager separately. Dependencies are then available for offline build/test work; provider calls and remote databases still require network access.

For Codex environments that expose setup and maintenance scripts, configure the command above in both. Configure persistent task environment variables in the environment settings; do not assume shell exports from setup survive into the agent phase. Setup-only secrets may be unavailable later. The [official Codex Cloud environment guide](https://learn.chatgpt.com/docs/environments/cloud-environment) describes these lifecycle rules and caching. Environment offerings differ; these repository commands also work in other Linux workspaces without Codex-specific APIs.

Do not put setup scripts under the ignored `.codex/` directory. The checked-in entry point is `scripts/setup-agent.mjs`, and `AGENTS.md` explains how agents should work in the repository.

## Build and test without services

```sh
npm run build
npm run test -w @identitybox/web
npm run test -w @identitybox/api
npm run test -w @identitybox/transform-runner
```

Leave `TEST_ADMIN_DATABASE_URL`, `TEST_DATABASE_URL` and `TEST_GVISOR` unset when these runtimes are unavailable. Database and live isolation cases use explicit skips. Some service-independent tests create loopback HTTP servers; the sandbox must permit local listening. Report skips and sandbox failures separately from assertion failures.

## Run with PostgreSQL and no Docker

Use a dedicated development PostgreSQL instance, version 17 matching Compose. It needs the extensions and administrative privileges used by the migrations, plus a separate application login with `NOSUPERUSER NOBYPASSRLS`. Do not use the administrative connection as `DATABASE_URL`: that would bypass the tenant protection the application is meant to exercise.

For a Linux workspace with PostgreSQL server/client binaries installed, the following creates an isolated native cluster. Run as a non-root user; `initdb` refuses root. If the workspace runs as root, have the environment provision PostgreSQL under its dedicated OS service user instead. On distributions with versioned binaries, add their directory (for example `/usr/lib/postgresql/17/bin`) to `PATH` first.

```sh
# First-time initialization only; keep this directory outside the checkout.
export IDENTITYBOX_PGDATA="/tmp/identitybox-pgdata"
initdb -D "$IDENTITYBOX_PGDATA" -U identitybox_admin --auth-local=trust --auth-host=scram-sha-256 --pwprompt
# Enter identitybox_admin for the disposable local development password.
pg_ctl -D "$IDENTITYBOX_PGDATA" -l /tmp/identitybox-postgres.log -o "-h 127.0.0.1 -p 5432 -k /tmp" -w start
createdb -h /tmp -U identitybox_admin identitybox
psql -h /tmp -U identitybox_admin -d identitybox -v ON_ERROR_STOP=1 -f database/init.sql
```

These names/passwords match `.env.example`. Trust authentication here applies to local Unix sockets in the isolated development workspace only. For hosted PostgreSQL use its supplied credentials and TLS configuration, provision the equivalent application role, and set `ADMIN_DATABASE_URL` and `DATABASE_URL` in `.env` or persistent environment settings. Never bootstrap over an existing production database. `database/init.sql` creates a role and is intended for first-time initialization, not repeated execution.

On a resumed workspace with the native cluster still present but stopped, restart it using the `pg_ctl ... start` command; do not rerun `initdb` or `CREATE ROLE`. Check `pg_isready -h 127.0.0.1 -p 5432` before starting another server. Container caches may preserve files without preserving running services.

Then run:

```sh
npm run migration:run
npm run tenant:create -- "Cloud demo" owner@example.com --demo
npm run dev:services
```

Create the tenant once; use `npm run tenant:list` to find it on subsequent runs. `dev:services` starts API, web and worker without invoking Compose or applying migrations. Stop the process group with Ctrl-C. Stop the native database when finished using `pg_ctl -D /tmp/identitybox-pgdata -m fast -w stop`.

For an environment with working Docker, the regular `npm run dev` path remains simpler. Do not run `dev:all`, `dev:restart` or `dev:runner` in a workspace without the required Docker/gVisor capabilities.

## Browser preview

The default web server listens on loopback port 5173. If the platform requires an externally bound preview server, start the API, worker and web in separate terminals:

```sh
npm run dev -w @identitybox/api
npm run worker:dev -w @identitybox/api
npm run dev -w @identitybox/web -- --host 0.0.0.0
```

Do not also run `dev:services`, which would duplicate those processes. Forward only the frontend port through the workspace's authenticated preview. Vite proxies `/auth`, `/api` and `/mcp` to the API on loopback port 3000. For a preview hostname rejected by Vite, set `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` to that exact hostname before starting Vite; do not disable host checks globally. Set `APP_ORIGIN` to the preview's browser origin for generated login/redirect links. Keep development login behind the workspace access controls.

Verify the browser reaches the tenant selector, can sign in to the seeded tenant, and can open identities/accounts. Confirm a queued task completes with the worker. A listening Vite port or successful build does not establish these checks.

## Disposable integration database

Provision a separate empty database on the development server, reusing the development application role only within that disposable instance:

```sh
createdb -h /tmp -U identitybox_admin identitybox_test
psql -h /tmp -U identitybox_admin -d identitybox_test -v ON_ERROR_STOP=1 -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO identitybox_app;'
export TEST_ADMIN_DATABASE_URL=postgres://identitybox_admin:identitybox_admin@127.0.0.1:5432/identitybox_test
export TEST_DATABASE_URL=postgres://identitybox_app:identitybox_app@127.0.0.1:5432/identitybox_test
npm test
```

Tests apply migrations and mutate tenant data. Never point these variables at a shared development or production database. For focused checks, use `npm run test -w @identitybox/api -- test/authentication/auth.test.ts` or the relevant domain test. Running the test suite is distinct from a browser acceptance test.

## Transform isolation and troubleshooting

When Docker/gVisor are unavailable, built-in transforms and ordinary CSV workflows remain usable, but custom JavaScript execution and validation cannot be exercised. Do not add an in-process evaluator, disable isolation or claim mock tests prove isolation. Use a suitable isolated runner environment following [the transform guide](transforms.md) when the task needs real scripts; API and worker require matching runner URL/token configuration.

For connection failures check PostgreSQL availability, both database URLs and migration completion. For queued work check the worker and its queue initialization. For HTTP 5xx check `logs/api-errors.log` and the response request ID. For unavailable npm downloads, fix setup-phase network access before retrying installation. Keep any credentials and logs out of commits.
