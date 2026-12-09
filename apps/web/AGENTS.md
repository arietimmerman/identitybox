# Frontend working guide

Read [README.md](README.md) for the source map, common change locations and
verification commands. Root `AGENTS.md` applies here too.

- `src/main.ts` is the entrypoint. `src/app/App.vue` owns the tenant session,
  transport, shell and page composition; `src/app/navigation.ts` defines stable
  hashes and workspace areas.
- Start domain changes in `src/features/<feature>/`. Page components belong in
  `views/`, feature editors in `components/`, and related TypeScript models and
  helpers beside those folders. Keep single-use code with its feature.
- `src/shared/components/` contains cross-feature selectors and the transform
  editor. `src/shared/api/` contains the JSON client; `src/shared/styles/` contains
  global styles. Shared modules must not depend on `features` or `app`.
- Use direct relative imports and preserve component props, emitted events,
  hash URLs and tenant-aware transport when reorganizing. Keep login accounts explicitly linked to governed identities. Platform permissions are
  entitlements of the built-in application and become effective through provisioning.
- Reuse browser-safe API contracts or type-only imports from the backend;
  never pull server services, database code or JavaScript execution into Vue.
- Keep configuration focused, use searchable/paginated selectors for large
  datasets, and leave durable jobs and permission enforcement on the backend.
- Validate changes with `npm run build -w @identitybox/web` and
  `npm run test -w @identitybox/web`. Update `test/` entrypoints after moves.
  Report browser and live-service checks separately from build/test results.
- Apply formatting with `npm run format -w @identitybox/web` and verify with
  `npm run format:check -w @identitybox/web`. Frontend Prettier settings match
  the API's two-space indentation, single quotes and 100-column print width.
