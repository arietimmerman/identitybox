# Identitybox backend

Start with [`src/app.module.ts`](src/app.module.ts) for the HTTP application, [`src/worker.ts`](src/worker.ts) for background processing, and [`src/cli.ts`](src/cli.ts) for migration and tenant commands.

## Where code belongs

```text
src/
  main.ts, app.module.ts      HTTP bootstrap and composition
  worker.ts                  PostgreSQL job runner bootstrap
  compact.ts                 Shared HTTP/job context for compact release lines
  cli.ts                     Administrative commands
  contracts/                 Browser-safe client code
  interfaces/
    http/                    HTTP exception translation
    mcp/                     Streamable HTTP bridge to the shared JSON API gateway
    api/                     Canonical JSON API, discovery and domain dispatch
  modules/
    domain.module.ts         Explicit service/worker/guard registration
    authentication/          Sessions, OIDC and authentication guards
    tenants/                 Tenant creation and demo population
    identities/              Subjects, attributes, mapping and refresh
    applications/            Connected apps, accounts, entitlements and connectors
    roles/                   Business roles, membership and rule evaluation
    workgroups/              Governance teams
    access-requests/         Requests, approvals, workflows and notifications
    provisioning/            Intended access and fulfillment execution
    certifications/          Review campaigns and decisions
    internal-access/         Platform capability definitions, scoped tags and authorized object views
    reporting/               Report definitions, query compilation and execution
    tasks/                   Scheduled domain jobs
  platform/
    config/                  Workspace paths shared by source and compiled code
    database/                Connections, tenant transactions, entity/migration registries
      migrations/            Fresh-install baseline and system bootstrap
    mail/                    Shared Scaleway email delivery
    jobs/                    Durable pg-boss dispatch
    observability/           Error logging
    security/                Credential protection and network safeguards
    transforms/              Transform language and isolated-runner client

test/<domain>/              Domain unit and PostgreSQL integration tests
  architecture/             Dependency boundaries and canonical API contract coverage
  support/                  Shared test clients
scripts/                     Build cleanup and recursive test discovery
```

## File conventions

- `*.service.ts`: application/domain behavior, validation orchestration and persistence.
- `*.dto.ts`: class-validator request shapes, shared by HTTP and MCP operations.
- `*.entity.ts` / `*.entities.ts`: TypeORM mappings owned by that domain. Relationships use explicit IDs and tenant-scoped database constraints.
- `*.policy.ts`: domain types, eligibility checks and pure rules; `*.types.ts` contains types alone.
- `*.operations.ts`: authorized domain operation handlers invoked by the shared API. Their Nest decorators provide binding metadata; **do not register them as HTTP controllers** or rename them casually.
- `*.controller.ts`: real HTTP entry points, JSON API, MCP and authentication/OIDC.
- `*.worker.ts`: background domain execution. Queue registration stays in the worker bootstrap.
- `*.registry.ts`: explicit lists needed by composition/discovery. Prefer direct imports over broad barrel exports.

Domain folders share `DomainModule` because governance services have explicit cross-domain dependencies. `PlatformModule` provides tenant transactions, TypeORM and transforms. `ApiModule` adds transport adapters and operation handlers. The worker bootstraps `DomainModule` directly, so HTTP controllers are not created for background processing.

## Following a request

HTTP `/api/v1` and MCP `/mcp` call `interfaces/api/api.service.ts`. The shared dispatcher resolves a canonical method/path and invokes its domain handler with the same guards, DTO validation and parameter pipes. `GET /api/v1/operations` and MCP discovery describe this registry. Domain services use `TenantContext` for PostgreSQL tenant RLS and audit attribution. Authentication remains under `/auth`. See [Management API](../../docs/api.md).

Add feature operations and DTOs under the owning domain, and register handlers in `interfaces/api/domain-operations.registry.ts`. Do not add separate UI or agent implementations. Browser code imports only browser-safe contracts and type-only domain definitions.

## Development and verification

For hosted agents and environments without Docker, follow [cloud development](../../docs/cloud-development.md). Product vocabulary and behavior boundaries are in the [product guide](../../docs/product.md).

Run these from the repository root:

```sh
npm run build
npm run test -w @identitybox/api
npm run test -w @identitybox/api -- test/api/api.test.ts
npm run format:check -w @identitybox/api
npm run format -w @identitybox/api
```

API tests use cached TypeScript emission with four isolated processes; builds provide type checking. Root `npm test` disables database/live-runtime/scale checks for fast routine validation. Use root `npm run test:full` exceptionally for serial database tests and opt-in million-record coverage. Focused workspace tests continue to honor configured database URLs.

Database tests require `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` pointing to disposable PostgreSQL. Without them those integration tests are explicitly skipped. `npm test` additionally runs the transform-runner and frontend tests; live gVisor cases require their separate runtime configuration. A build does not establish runtime health.

Builds clean `dist/` before compilation so removed files cannot remain executable. API, worker and CLI entry-point paths remain stable. `.env` and default error-log paths are resolved from the workspace root independently of the launch directory. Baseline SQL is excluded from automatic formatting. See [schema and scale](../../docs/simplification-and-scale.md).

MCP clients use `/mcp` with the same bearer token and tenant header. See [MCP](../../docs/mcp.md). HTTP and MCP both call `interfaces/api/api.service.ts`; keep protocol-independent API behavior there.

## User impersonation

Tenant administrators can use **Impersonate user** in the workspace header to select
an identity using the searchable directory. The identity needs an enabled, linked
Identitybox login account. The session uses that account's permissions, identity,
requests and assigned work. A persistent warning identifies both users; **Stop
impersonating** restores the original session. Switching reloads the workspace to
clear previously loaded data. Nested impersonation is rejected.

Impersonation lasts at most one hour and cannot outlive the original login session.
Every authenticated request checks the target's login access and the original
administrator's current access. Original-session logout revokes its impersonation
sessions. An expired or revoked impersonation session returns the browser to the
original session, which is validated again.

Apply migrations before using this feature. `impersonation_sessions` retains the
administrator ID, target login user ID, start time and end time (set when the token
is deleted; expiry is enforced independently). Its changes enter `audit_events`.
Existing domain audit events retain the effective user in `actor` and add the
original administrator in `impersonator_user_id`. HTTP server-error logs also
include `impersonatorId`. Tokens are never included in those audit records.
Background workers retain their existing actor semantics; the initiating request's
audited changes carry impersonation attribution, rather than relabeling subsequent
worker activity as an interactive user action.
