# Backend navigation and invariants

Read `README.md` in this directory for the backend map, dependency wiring, file conventions and targeted verification commands. Repository-level `AGENTS.md` remains authoritative for product behavior, tenant isolation and runtime checks.

- Keep `src/main.ts`, `src/worker.ts`, `src/cli.ts` and `src/app.module.ts` small. Place domain behavior in `src/modules/<domain>` and transport adapters in `src/interfaces`.
- Keep services, DTOs, entities, operation handlers and workers in their named files. Use direct imports; do not add root-level compatibility re-exports after moving files.
- Domain services and shared platform utilities must not import HTTP/SCIM adapters. The database registries and module composition files explicitly assemble domain dependencies.
- `*.operations.ts` classes define canonical method/path, authorization and validation metadata. Only `ApiModule` registers them as providers; HTTP and MCP share `ManagementApi` and `DomainInvoker`. Avoid duplicate routes or separate UI/agent execution paths.
- Add new migrations to `src/platform/database/migrations` and its explicit registry. Never alter applied migration SQL or change entity metadata as a side effect of a file move.
- Retain tenant transaction context, RLS, audit actor attribution, permission guards and isolated JavaScript execution. Do not bypass domain services from transports.
- Mirror the domain under `test/`; mark database-dependent tests with the existing environment-variable skip convention. The test runner discovers nested `*.test.ts` files automatically.
- Use `npm run format -w @identitybox/api` after edits. Validate with the workspace build and relevant tests; report database/external-runtime checks that were skipped.
- After moving shared transform code, check `apps/transform-runner/server.mjs` and both runner Dockerfiles. After moving infrastructure, verify `.env`, logging, migration and compiled entry-point paths.
