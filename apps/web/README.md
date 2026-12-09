# Identitybox frontend

Vue 3, TypeScript and Vite. Start at `src/main.ts`, which mounts the app shell
and loads the global stylesheet.

## Source map

```text
src/
  main.ts
  app/
    App.vue                     Tenant login, session, workspace shell and page composition
    navigation.ts               Page labels, areas, groups and stable URL hashes
  features/
    access-requests/             Requests, approvals, catalog, removal and workflow editor
    accounts/                   Application accounts and manual identity correlation
    applications/               Application setup, inventory and connector configuration
    certifications/             Personal access reviews and administration of campaigns
    directory/                  Directory objects shared with the current user
    entitlements/               Application entitlements and ownership
    fulfillment/                Personal fulfillment tasks and administration of fulfillment
    identities/                 Identity directory, attribute configuration and presentation
    lifecycle/                  Identity lifecycle statuses and account action rules
    notifications/              Current user's notifications
    reports/                    Report builder, recursive filters and report model
    roles/                      Business roles, assignments and membership
    security/                   Login security, identity providers and platform permissions
    tasks/                      Run, schedule and monitor background jobs
    workgroups/                 Workgroup administration
  shared/
    api/api-client.ts          Shared JSON transport client
    components/                 IdentitySelector, OwnerSelector and TransformPipeline
    styles/global.css           Global theme, layout and shared control styles
```

Each feature keeps its page components in `views/`, its feature-specific editors
in `components/`, and its supporting TypeScript models beside those folders.
Small features can consist of a single view. Filenames describe the domain or
control; open the feature folder before searching the whole frontend.

## Finding the right change

| Change | Start here |
| --- | --- |
| Navigation, workspace areas or page mounting | `src/app/navigation.ts`, `src/app/workspace-pages.ts` and `src/app/App.vue` |
| Tenant login, authentication state or transport setup | `src/app/App.vue` |
| OIDC redirect or callback handling | `src/features/security/oidc.ts` |
| Connector connection, resource or operation editor | `src/features/applications/components/` |
| Lifecycle status keys and account action rules | `src/features/lifecycle/views/Lifecycle.vue` |
| Identity attributes, sources and refresh configuration | `src/features/identities/views/IdentityConfiguration.vue` |
| Mapping/provisioning transform editor | `src/shared/components/TransformPipeline.vue` |
| Identity/workgroup ownership picker | `src/shared/components/OwnerSelector.vue` |
| Request approval workflows | `src/features/access-requests/components/WorkflowBuilder.vue` and `workflow.ts` |
| Report filter behavior and types | `src/shared/components/QueryFilter.vue` and `src/shared/query-model.ts` |
| Shared appearance | `src/shared/styles/global.css` |

## Boundaries and conventions

- `app` composes features and supplies the tenant-aware `request` prop. Keep
  session ownership here; feature components use the supplied transport.
- Keep feature-specific components, types and helpers in their feature folder.
  Move a control into `shared` when multiple features use it. Shared code should
  not import feature or app modules.
- Use direct relative imports. Import a specific component or model rather than
  adding barrel files that hide ownership or introduce dependency cycles.
- The frontend currently reuses pure contracts and type definitions from
  `apps/api/src/contracts`, connector configuration and transform core modules.
  Keep those imports browser-safe and use `import type` for types. Do not import
  backend services, entities or database infrastructure into the frontend.
- Pages use the existing hash navigation; some views serve both personal work
  and administration through props. Preserve URL hashes and prop/event contracts
  when moving or splitting components. UI visibility does not replace API permissions.
- Accounts and Entitlements are the canonical application inventory directories. Application
  overviews link to them with `?applicationId=...`; identities link to Accounts with
  `?identityId=...`. Keep filters and pagination in the hash URL and preserve the return
  context when opening entitlement details. Add inventory actions to these directories
  rather than duplicating tables in application or identity screens. Relationship evidence,
  personal tasks and administrator configuration retain their own focused views.
- Prefer focused Vue components for cohesive editors. Keep server-side search,
  pagination and background job behavior intact when extracting UI sections.
- Component-specific styles belong in their component's scoped style block;
  shared styles live in the global stylesheet. Preserve cascade order when
  changing existing global rules.

The shared identity selector uses fixed-size circular initials avatars for the selected
identity and directory results, with centered initials and no shrinking in flex layouts.

## Development and verification

For hosted agents and environments without Docker, follow [cloud development](../../docs/cloud-development.md). Product vocabulary and behavior boundaries are in the [product guide](../../docs/product.md).

Run from the repository root:

```sh
npm run dev -w @identitybox/web
npm run build -w @identitybox/web
npm run test -w @identitybox/web
npm run format -w @identitybox/web
npm run format:check -w @identitybox/web
```

Formatting uses Prettier with the same two-space indentation, single quotes and
100-column print width as the API. Run `format` to apply it and `format:check`
to verify source, tests and frontend configuration.

The frontend runs on `127.0.0.1:5173` and proxies `/api`, `/auth` and `/mcp` to the API
on port 3000. For a working local tenant, follow the root README's full-stack
startup instructions (`npm run dev`, with the transform runner when needed).

The build runs Vue/TypeScript checking followed by Vite bundling. Frontend tests
in `test/` exercise connector editor components with a Vue test renderer,
identity attribute presentation, and OIDC browser-flow handling with mocked
browser globals. They require no browser or API. Update their entrypoint paths
when moving components. Build and unit tests do not establish browser or service
health.

## Identitybox branding and social sharing

The public product name is **Limosa Identitybox**. Internal workspace names, connector
identifiers and database records retain their existing identifiers. The shared
`IdentityBoxBrand.vue` renders the approved flying godwit and a large Limosa wordmark
with a smaller Identitybox descriptor. Global Bootstrap primary controls use the navy
palette while success/warning/danger states retain their semantic colours.

`index.html` includes crawler-readable Open Graph and Twitter metadata for the
planned application origin `https://limosa.io/`. Public demos use the trusted
`APP_ORIGIN` and tenant-specific URL in the API-rendered shell. Changing these
sources does not configure DNS, OAuth callbacks or deploy the new origin.

Run `npm run social:generate` to regenerate both sites' assets from the approved
transparent bird at `scripts/brand/limosa-bird-source.png` and the card layout at
`scripts/social/card.html`. Requires Playwright Chromium, no API/database. Outputs
include the transparent bird, 16/32-pixel favicons, 180-pixel Apple icon,
192/512-pixel application icons, manifest, 1200 × 630 social card and square avatar.
The small icons use a white bird on navy for visibility in both browser themes.
The old social image URL remains available as an alias with the new artwork.

Verify crawler image URLs and refresh social preview caches after deployment.

## Shared UI primitives

`workspace-pages.ts` defines the page components, static props and explicitly needed
session props for every navigation section. The shell enforces workspace-area
visibility; backend permission checks remain authoritative. Authentication, tenant
management and consent keep their explicit entry flows.

Use `usePagedQuery` for server pages, `useAsyncResource` for scoped detail/preview
requests and `useMutation` for writes. Resources discard obsolete responses and
stop publishing after disposal. `useDraft` compares caller-defined persisted
projections rather than transient UI state. Keep domain save payloads explicit.

`PagedSelectionDialog` owns search, request ordering, paging and dismissal through
`AppDialog` and `DirectoryResults`. Callers own stable keys, selections and their
limits. `hasMore` pages show a shown-record count rather than an invented total.
`FormField`, `AppButton` and `EditorActions` consolidate native controls; richer
controls remain explicit. FormField forwards validation attributes and events to
its native control. AppButton is for text-only labels and defaults to `type=button`;
use `type=submit` when submitting a form.

Accounts and Workgroups use `ReportDirectory` for focused lists. Advanced report
configuration belongs on Search & reports; see [reporting](../../docs/reporting.md)
for URL compatibility and preserved export behavior.
