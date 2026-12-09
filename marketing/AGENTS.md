# Marketing website and product releases

This folder is an independent Node 22 marketing application. Root instructions apply. Keep work local unless deployment is explicitly requested.

## Write release news with product changes

For every customer-visible product change, add or update a JSON release note in `marketing/releases/` in the same product commit. Read the actual code, relevant documentation and tests; vague commit subjects alone are insufficient evidence. Historical backfills use the original change date and reference the source commits. Do not announce internal refactors, infrastructure details or unverified capabilities as user features.

Each note needs `id` (stable lowercase hyphenated slug), `date` (valid YYYY-MM-DD), `version`, `title`, `summary`, and preferably `commits` (source commit hashes). Lead with the concrete benefit for users or administrators. Explain what they can do, who benefits, and any setup requirement or limitation. Use understandable product language, avoid implementation jargon, and never invent adoption, performance, security certifications or availability claims.

Use calendar versions **YYYY.MM.DD.N**, such as **2026.11.10.1**. N is a unique per-message counter starting at 1 each day. Every new message for that date takes the highest existing counter plus 1. Never share a version between messages, even when they describe the same product change batch. A new day restarts at 1; a copy correction retains the original version. Never renumber existing published messages. The publisher rejects duplicate versions. Choose a version explicitly when authoring; never generate it from the current clock on reruns. The date must match the version date. Versions identify individual product announcements; they do not prove production deployment or semantic-version compatibility. These historical notes are backfilled release groupings, not evidence of historical deployment.

Run `node marketing/scripts/publish-updates.mjs` from the repository root. Commit the release JSON, generated feed and any screenshot assets together. Do not hand-edit generated entries in `content/updates.json`; their source is the corresponding release JSON. The GitHub workflow regenerates the feed on relevant pushes to main and uploads an artifact. It does not invent notes for commits without them, deploy the site, or establish that a feature is live. Before pushing, follow the root full-test requirement.

For every new feature, updating the product releases page at `/updates` is mandatory in the same feature commit. Run the publisher and marketing build, commit the release JSON, generated feed and rendered page, and verify that the entry is visible. When deployment is requested, verify the published entry on the live marketing website before reporting completion.

## Capture actual product screens

Run `node marketing/scripts/capture-product.cjs` from the repository root with the frontend running at localhost:5173. Dependencies include Playwright Chromium and a local PostgreSQL admin/application configuration. The script creates or reuses **identitybox_marketing_screenshots**, migrates only that database and seeds the **Acme · Marketing examples** tenant. It runs a temporary real API with synthetic provider configuration and directs browser API requests to it; it does not fake API responses or edit the rendered DOM to pretend authentication.

Always authenticate as **John Doe, johndoe@example.com**, with the linked governed identity named John Doe. Verify an authenticated session, intended permissions and absence of the anonymous-demo state before capture. Use only synthetic records. Populate each pictured feature: identity rows; attribute source/target mappings; relevant application configuration; and, for credential providers, named Azure/AWS examples with linked provider cards and recognizable secret aliases. Never use actual cloud credentials or fetch secrets. Empty states are appropriate only when the announcement specifically describes that empty state.

Capture the actual changed screen or focused editor, with useful example data visible, at a consistent 1440 × 1000 viewport and device scale 1. Wait for loading to finish, verify the expected feature content, remove transient menus/errors and scroll to a useful framing. Preserve the product UI. Inspect the resulting images for readability, unrelated private data, credentials, error messages and accidental empty states. Do not use a general directory screenshot as proof of a more specific feature.

Save PNG/WebP files in `marketing/public/screenshots/` with stable lowercase hyphenated filenames. Add `image`, descriptive `imageAlt`, and an honest `imageCaption` to the release source. State that records and providers are examples; do not imply synthetic vaults are connected to real cloud services. Rebuild the feed and verify image rendering on `/updates`, including a mobile viewport. If capture is unavailable, leave the image out and report the prerequisite instead of fabricating a screenshot.

For connector setup, missing-account policy and OpenAPI screenshots, run
`node marketing/scripts/capture-release-features.cjs` with the same prerequisites.
It uses the isolated John Doe workspace and captures unsaved configuration examples;
it does not connect a provider or run an import. `capture-workflow.cjs` captures the
visual workflow editor and form preview with synthetic request data.

## Checks

Run `node --test marketing/test.mjs` and syntax checks for modified scripts. For release content, run the publisher twice to check stable output. Check dedicated marketing routes and the updates page in a browser when changing layout, including release labels and screenshots. Report exactly what was verified; do not treat backend tests as visual acceptance.

## Feature-page maintenance

Author editorial pages in `pages/*.md`, with YAML metadata and Markdown prose.
Eleventy uses `templates/base.njk` for the shared shell and `templates/components/`
for navigation, footer, calls to action, screenshot frames and diagrams. Keep HTML
where the visual layout needs it; preserve existing classes and accessible semantics.
Do not edit generated `public/*.html` or use it as build input. Contact and privacy
also have independent Markdown sources.

Install build dependencies with `npm ci --prefix marketing` (plus root `npm ci` for
connector manifests), then run `npm run build --prefix marketing`. The old command
`node marketing/scripts/build-pages.mjs` remains supported. Commit regenerated HTML
with the sources. Run `npm test --prefix marketing` for route/inquiry checks and a
clean temporary-directory build; run the connector browser checks when relevant.
Use `npm run dev --prefix marketing` for development. It builds first, then starts
both the Eleventy watcher and Node marketing server; do not start only the server
when editing Markdown or templates. The watcher rebuilds generated HTML on saves.
The site is served at http://localhost:3090 with the real release feed and inquiry
API. Browser refresh remains manual; `--watch` does not enable browser live reload.

The full-stack **Identitybox: start all** and **Identitybox: restart all** tasks
include this combined command. **Tasks: Run Build Task** (`Ctrl+Shift+B`) starts
the full environment. Use **Identitybox: marketing** via Tasks: Run Task only
when running marketing separately; it no longer starts automatically on folder open. Install root and marketing dependencies before running it. Keep
one instance per checkout; stop an existing standalone server before starting the
combined command. When restoring development services, ensure this task/watcher
is running too, including after a full workspace restart. Verify a source save
rebuilds HTML and the marketing URL responds; a running Node server alone is not
proof of an active content watcher. `npm start --prefix marketing` remains the
production/static-server command and does not build or watch.

Connector capabilities remain derived from product manifests through
`scripts/connector-pages.mjs`; `pages/connectors.11ty.js` generates their pages.
Keep claims grounded in `docs/product.md` and the relevant feature guide. Retain
keyboard navigation, a skip link, reduced-motion support and real image captions.
HTML/CSS diagrams represent conceptual workflows; never present them as actual
product screens. Screenshot crops may remove navigation or whitespace but must
preserve the real rendered content and synthetic John Doe session.

## Site addresses and public demo

Keep marketing/product origins and demo/MCP paths in `site.config.json`; use the
shared `scripts/site-config.mjs` resolver instead of hardcoded deployment links in
pages or templates. The header must retain an obvious public-demo CTA on desktop
and mobile. Link only to a verified published demo; tenant creation alone does
not publish it. Domain configuration updates rebuild through the dev watcher.
For production moves, align `APP_ORIGIN`, marketing `PUBLIC_ORIGIN` (or
`MARKETING_DOMAIN` in Compose), DNS/TLS and OAuth provider callbacks separately;
a local configuration edit does not authorize deployment. See README.md.

## Website search

The shared header searches `public/search-index.json`, generated in the Eleventy
`eleventy.after` hook from rendered main content. Preserve API-independent search
and direct generated-file result links. Release news is rendered into HTML from
`content/updates.json`; rebuild after publishing notes. Keep the release JSON
workflow rather than editing the generated feed. Validate search against a plain
static file server with `node --test marketing/test-search.mjs`.
