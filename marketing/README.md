# Identitybox marketing

Independent Node 22 application, without third-party runtime dependencies. Run `cd marketing && npm run dev`, then visit http://localhost:3090. Run `npm test` here for backend and static-build checks (build dependencies must be installed). The product workspace and its deployment are independent.

The responsive landing page explains inventory, approvals, fulfillment and evidence. `/updates` displays the public feed. `/api/requests` validates support/sales inquiries and persists them to private JSONL storage. It then sends the inquiry to the configured inbox through Scaleway Transactional Email. While sending is enabled, the form confirms receipt after provider acknowledgement. When the monthly allowance is exhausted or zero, it confirms private receipt for manual follow-up. Keep data backed up, restrict operator access, and establish retention and a monitored response process before accepting real inquiries. Update the privacy notice with the operator's legal identity, contact details and retention policy before launch.

## Contact email

Configure the marketing Node process with these runtime settings. In the GitHub `production` environment use a secret for the DSN and variables for the remaining settings.

| Setting | Value |
| --- | --- |
| `MARKETING_MAIL_MONTHLY_LIMIT` | Maximum attempts per UTC calendar month, 0–300. Defaults to 0 (private storage only). Set a positive limit only with an approved sending budget. |
| `MARKETING_CONTACT_TO` | Monitored inbox for both sales and support |
| `MAIL_FROM_ADDRESS` | Sender on a verified domain in the Scaleway project |
| `MARKETING_SCALEWAY_DSN` | Marketing-only send credential, formatted as `scaleway+api://PROJECT_ID:API_SECRET_KEY@default?region=fr-par` |

Give the credential the project-scoped `TransactionalEmailEmailApiCreate` permission. Replies go to the visitor's address. For local development, `npm run dev` reads these settings from the ignored `marketing/.env` or the process environment. The standalone Compose deployment accepts the same variables.

Each attempt reserves a slot under `DATA_DIR/mail-attempts/YYYY-MM` before sending. Keep this directory on the persistent inquiry volume. All website instances must share it. Provider failures and timeouts consume a slot. Other applications also consume the organization’s Scaleway free allowance.

Mail errors return HTTP 503 and leave the inquiry in private storage. The server logs the inquiry reference and, on acceptance, the provider message ID. Use the reference to locate an inquiry in `requests.jsonl` for manual follow-up. A timeout can occur after provider acceptance, so check Scaleway's activity before resending. Earlier stored inquiries are not sent automatically.

To verify a release, submit a labeled test through the deployed form, match its reference to the provider activity, and check the monitored inbox and reply address.

## Customer updates

Include a JSON file in `marketing/releases/` with each customer-visible product change:

```json
{"id":"clearer-access-reviews","date":"2026-11-10","version":"2026.11.10.1","title":"Review access with more confidence","summary":"Explain what people can now do, who benefits and any relevant limitations. Avoid internal implementation details."}
```

On pushes to main affecting product code or release notes, GitHub Actions validates and merges release notes into the public feed and commits the result. IDs make reruns idempotent. Internal-only changes need no announcement. This deliberately uses authored customer copy rather than publishing raw commits or inventing product benefits. A product commit without a release note produces no new entry. Add release notes to your development review checklist. Run `node marketing/scripts/publish-updates.mjs` to preview locally. Branch protection must allow the workflow bot to push, or change the workflow to open a pull request. No credentials or customer information belong in release notes.

The workflow publishes repository content and uploads a site artifact; it does not deploy a running website. Once deployment is authorized, connect the generated feed commit or artifact to the marketing deployment pipeline. Local commits trigger nothing until pushed.

## Scaleway preparation (not deployed)

Use a separate VM or an explicitly allocated service on Scaleway. Install Docker Compose and Caddy, point a dedicated marketing domain at the host, set MARKETING_DOMAIN, then use `docker compose -f marketing/deploy/compose.yaml up -d --build` from the repository root. Install the Caddyfile after setting its environment variable. HTTPS terminates at Caddy; the Node port binds only to loopback. The container runs without root and persists inquiries in the named volume. Verify volume ownership allows UID 1000 writes on the target Docker installation before launch.

Back up the inquiries volume securely, restrict SSH, allow only 80/443 publicly, and monitor `/health`. Verify HTTPS, same-origin form submission, durable storage after restart and backup recovery on the actual host. No infrastructure, DNS, production configuration or deployment has been changed by this work.

## Update screenshots

Updates use full-width editorial cards. To attach a real product screenshot, place a PNG or WebP in `marketing/public/screenshots/` using a lowercase hyphenated filename. Add `image` (for example `/screenshots/identity-ownership.png`), descriptive `imageAlt` and an optional `imageCaption` to its release JSON, then regenerate the feed. Capture only a demo workspace with synthetic data, check the image for sensitive information, and show the actual feature described. Images sit beside the release description on wide screens and below it on smaller screens. Selecting the image or “View full size” opens a viewport-filling viewer. Close, Escape or a click beside the image returns readers to the page. Updates without screenshots retain the spacious text layout.

## Pages

The home page introduces the product and links to dedicated `/platform`, `/updates`, `/contact` and `/privacy` pages. Each route serves its own HTML document, title and main content; navigation works without client-side routing. The updates feed and inquiry submission progressively load through the shared browser script.

To recapture populated product screens, run `node marketing/scripts/capture-product.cjs` from the repository root with the product frontend on port 5173. It requires local database admin permission to create `identitybox_marketing_screenshots`; both database URLs must target loopback. The script migrates only this dedicated database, seeds an Acme example tenant, names and links the administrator identity John Doe (`johndoe@example.com`), authenticates through development login, and verifies the session is authenticated. A temporary API supplies two synthetic credential-provider configurations with display-name links seeded in the isolated database. No provider is contacted and no real secret values are supplied. Browser requests go to this real temporary API; responses are not mocked. Captures replace the images in `public/screenshots/`, then the session is logged out and the temporary API closes. The dedicated example database remains for reproducible reruns. Existing development tenants and service configuration are unchanged.

Release authoring, calendar versioning and screenshot conventions are maintained in [AGENTS.md](AGENTS.md). Updates display a `Release YYYY.MM.DD.N` badge; the version date matches the announcement date, and every message has a unique version. The final counter starts at 1 each day and increments for each new message that day. The publisher rejects duplicate versions. Historical entries use backfilled calendar groupings rather than verified deployment versions.

## Enterprise marketing pages

The site uses [Eleventy](https://www.11ty.dev/docs/) to generate 14 core pages and
32 connector detail pages. Markdown is the source for editorial content; Nunjucks
layouts and HTML components preserve the existing visual design. The deployed
server still serves ordinary static HTML and has no third-party runtime dependencies.

From the repository root:

```sh
npm ci                         # Product dependencies used to read connector manifests
npm ci --prefix marketing      # Locked, build-only Eleventy dependency
npm run build --prefix marketing
npm test --prefix marketing
```

`node marketing/scripts/build-pages.mjs` remains a compatible build command.
Commit source changes and regenerated HTML together. The generator never reads
existing HTML as input: a build into an empty directory recreates every page,
including contact and privacy. `MARKETING_OUTPUT_DIR=/tmp/marketing-preview` can
be used to inspect HTML separately; assets remain under `public/`.

| What to edit | Source |
| --- | --- |
| Page copy, headings, metadata, section order | `pages/*.md` |
| Document shell, metadata, shared page sections | `templates/base.njk` |
| Header, footer, brand, AI diagrams, calls to action | `templates/components/*.njk` |
| Reusable screenshot frames and workflow steps | `templates/components/screenshot.njk`, `workflow.njk` |
| Connector capability data, catalog, detail markup | `scripts/connector-pages.mjs` |
| Connector page generation | `pages/connectors.11ty.js` |
| Build configuration | `eleventy.config.mjs` |
| Presentation and browser interactions | `public/style.css`, `public/home.css` (front page only), `public/app.js` |

Each Markdown page starts with YAML front matter containing `title`, `description`,
`permalink` (the output filename) and `route` (the canonical public path). Set
`cta: true` and `aiBridge: true` to append those shared sections. Use Markdown for
headings, paragraphs and lists. Keep HTML wrappers for grids, rich illustrations,
forms and other structures whose classes control the design. Blank lines separate
Markdown from surrounding HTML; keep standalone HTML links and spans on separate
opening/content/closing lines so Markdown does not wrap them in extra paragraphs.
See `pages/index.md` for an example and `pages/privacy.md` for a simple prose page.

Reuse visuals with `{% include "components/ai-architecture.njk" %}`. Import
`screenshot` or `workflow` macros in pages that need them. Screenshots take a file
stem, a descriptive screen title and an optional caption. Place each screen beside the feature or step it illustrates. Workflow steps are title/description pairs. The integrations
page uses `{% connectorCatalog %}` so the catalog remains generated from product
manifests. Do not paste a generated catalog into Markdown.

For editing, run `npm run dev --prefix marketing`, then preview at
http://localhost:3090. This builds once before starting the server, then runs
Eleventy watch and the Node server together. Saving Markdown, templates or
Eleventy configuration automatically rebuilds HTML. Refresh the browser to see
changes; this setup rebuilds files but does not inject browser live reload.
Both child processes stop when the development command is terminated or either
process exits. Root dependencies provide `concurrently`; install both dependency
sets using the commands above.

VS Code automatically starts **Identitybox: marketing** when the workspace opens,
after you allow automatic tasks. You can also use **Tasks: Run Task → Identitybox:
marketing**. Only one instance of that task runs at a time. Stop an old standalone
marketing server before starting this combined task to avoid a port conflict.
After a full workspace restart that stops development processes, relaunch the
marketing task as well. The Node server preserves the inquiry API and release
feed. `npm start --prefix marketing` serves built files without a watcher;
`npm run build:watch --prefix marketing` remains available for rebuilding only. A new public route
also needs an entry in `server.mjs`; retain existing URLs when moving content.

`test-build.mjs` builds into an empty temporary directory, checks every output
against committed HTML and verifies a custom public origin. Tests never need a
product database or external provider. The existing connector browser test covers
pagination, filtering, no-JavaScript fallback and responsive connector pages.

Workflow diagrams use accessible HTML and CSS, stack on smaller screens and describe conceptual flows rather than claiming live product state. Product evidence uses actual screenshots from the authenticated John Doe fixture, including focused main-content crops. Images link to full-size files for inspection. The capture script also records dashboard, roles, access-request administration and certification campaigns. No screenshot changes the underlying UI or data; cropping removes navigation and excess whitespace only.

The architecture guide at `/architecture` explains system context, the evidence
model and execution boundaries. Its narrative is in `pages/architecture.md` and
its reusable diagrams are in `templates/components/`. Existing populated John Doe
captures remain unchanged; no screenshot content is fabricated or altered.

## Limosa Identitybox branding

The website presents Limosa Identitybox. `site.config.json` defines the marketing
and product origins, public demo path and MCP path. All product/demo links and
canonical/social metadata are derived from this configuration. See **Domains and
public demo** below. `MARKETING_PUBLIC_ORIGIN` can override the marketing origin
at build time. Runtime `PUBLIC_ORIGIN` separately controls same-origin inquiry validation;
set both consistently when deploying. No domain or deployment is changed by generation.

Shared bird, favicon, touch/app icons and social assets are generated alongside
the application with `npm run social:generate` from the repository root. The
approved source is retained in `scripts/brand/`; no generated asset depends on a
user-home image path. The navy palette coordinates with the application.
Historical release notes retain their original product names and versions.

## Enterprise integrations page

Edit `pages/integrations.md` for the integrations narrative;
`node marketing/scripts/build-pages.mjs` regenerates `public/integrations.html`.
Keep product scope aligned with the connector manifests under
`apps/api/src/modules/applications/connectors/definitions/`. In particular, Workday
and SAP SuccessFactors are read-only HR imports; the SAP reference does not cover
the wider SAP portfolio. The architecture illustration is conceptual and uses
original category icons, not third-party logos. The setup image is an authenticated
synthetic capture from `scripts/capture-release-features.cjs`.

Brand guidelines reviewed on 2026-11-13:

- [Microsoft](https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks)
- [Workday](https://www.workday.com/en-us/legal/workday-trademark-usage-guidelines.html)
- [SAP](https://www.sap.com/about/legal/trademark.html)

Use plain-text compatibility references and the page's attribution. These guidelines
restrict logo use; no license or written permission was supplied for this website.
Do not replace the original category icons with vendor logos without checking the
permission and terms for that specific asset and use.


### Connector catalog and detail pages

`scripts/connector-pages.mjs` reads the product's selectable connector manifests at
build time, adds curated category/setup/scope descriptions, and renders the full
catalog plus `/integrations/<connector-id>` pages. Internal platform connections
are excluded. Each detail page includes a conceptual architecture diagram,
supported and unavailable operations, provider-specific notes, connection fields,
and a provider documentation link when one is supplied by the manifest.

Run `node marketing/scripts/build-pages.mjs` from a checkout with root dependencies
installed (`npm ci`) and marketing build dependencies (`npm ci --prefix marketing`); generation uses the root TypeScript/ts-node packages to read
the manifests. Commit generated `public/integrations/*.html` alongside the source.
The deployed marketing server serves static output and needs no TypeScript runtime.

The catalog progressively enhances all 32 links with search, category filtering and
eight results per page. Query parameters retain filters and the current page across
reloads and browser Back. Without JavaScript all links remain visible. No automatic
sliding or motion is used. Add a category mapping for each new selectable connector;
the generator rejects unclassified entries rather than silently omitting them.

Validate generated routes with `node --test marketing/test.mjs`. Run
`node --test marketing/test-connectors.mjs` with root Playwright and Chromium
installed for pagination, filters, no-script behavior and every connector page at
four viewport sizes. Tests use temporary local servers and no external providers.


## AI-focused positioning and artwork

The home page and `/ai` are authored in `pages/index.md` and `pages/ai.md`. Shared
navigation, footer and AI components live in `templates/`. The AI architecture is
reused on `pages/architecture.md`. Regenerate with `npm run build --prefix marketing`.

“Full AI support” refers to the registered management interface exposed through
MCP: discovery and execution use the same application dispatcher as the UI. See
`docs/mcp.md`, `McpApi` and `ManagementApi` for the implementation. Sign-in, consent,
external provider authorization, current user rights and configured approval rules
remain applicable. The site describes connecting a compatible external assistant,
not an included chat model or an unattended provisioning guarantee.

The product owner supplied the positioning that AI is the main driver behind fast
development cycles. Copy does not claim quantified speed gains or a fixed release
cadence. Generated art is explicitly conceptual; authenticated product screenshots
remain separately labeled. Original generated PNGs live in `public/illustrations/`;
WebP copies provide smaller delivery assets without changing the composition.
`content/ai-artwork.json` records the built-in image-generation tool and exact prompts.
The HTML/CSS architecture diagram retains readable, accessible text at mobile sizes.

The live artwork uses the `-transparent.webp` variants: transparent empty space,
partly transparent soft shadows and opaque foreground objects. The original
versions are retained. `content/ai-artwork-transparent.json` records the edit
prompts and asset paths. Preserve alpha when re-encoding these files; do not
flatten them onto a background or lower the opacity of the entire illustration.

## Public MCP onboarding

`templates/components/mcp-start.njk` is reused on the home and AI pages. The AI
bridge advertises the same URL on product and connector pages. `pages/ai.md`
contains current client-specific steps and official documentation links. Set
`MARKETING_APP_ORIGIN` when building to choose the application host (default
`https://identitybox.scim.dev`); its `/mcp` endpoint is independent of the marketing domain.
Keep it aligned with the API's trusted `APP_ORIGIN`. The common URL uses manager
sign-in and explicit workspace consent, including new-account onboarding. Existing
organization members can still use their workspace-specific URL. See `docs/mcp.md`.
Deploy the API migration, backend and sign-in UI before publishing this entry point;
local verification is not production or third-party client acceptance evidence.

## Domains and public demo

Edit **`marketing/site.config.json`** to change site addresses in one place:

```json
{
  "marketingOrigin": "https://limosa.io",
  "productOrigin": "https://identity.limosa.io",
  "demoPath": "/9f1f5df3-0fbe-4193-9ead-045c3b5494f8/",
  "mcpPath": "/mcp"
}
```

These are the prepared deployment defaults: `https://limosa.io` for marketing and
`https://identity.limosa.io` for the product. They do not establish deployment status. The public demo tenant was checked
on November 13, 2026: its public page and unauthenticated session confirmed demo
access. If that tenant is replaced, change `demoPath` to the replacement tenant's
path. Verify it is actually published as a public demo before linking it.

Changing `productOrigin` moves **Open Identitybox**, **Try public demo**, homepage/footer
demo links and the advertised **MCP URL** together. Changing `marketingOrigin`
updates canonical URLs and social-image metadata across every generated page.
Vendor documentation links remain external and are not rewritten.

Run `npm run build --prefix marketing` after edits. The dev watcher also watches
this JSON file and resets Eleventy configuration automatically. Commit the config
and regenerated HTML together. No production domain is changed by a local build.

For environment-specific builds, these optional variables override the JSON:

| Variable | Overrides |
| --- | --- |
| `MARKETING_PUBLIC_ORIGIN` | Marketing origin |
| `MARKETING_APP_ORIGIN` | Product origin |
| `MARKETING_DEMO_PATH` | Public demo tenant path |
| `MARKETING_MCP_PATH` | MCP endpoint path |

Origins must be HTTP(S) origins without paths. Demo and MCP paths are relative to
the product origin; the default MCP path should stay `/mcp` unless the backend is
configured to serve a different endpoint. `scripts/site-config.mjs` validates and
resolves these values; templates use `site.productUrl`, `site.demoUrl` and `mcpUrl`.

When moving domains in production, also configure DNS/TLS, set the product API's
`APP_ORIGIN` to the product origin, and update provider OAuth callback URLs. Set the
marketing server's `PUBLIC_ORIGIN` to the marketing origin (the supplied Compose
file derives this from `MARKETING_DOMAIN`). These runtime values keep OAuth and
inquiry submission aligned with the generated links; the marketing build does not
change the backend or hosting configuration. Product callback paths remain
`/manager/google/callback` and `/manager/github/callback` for manager sign-in.

For the combined application/marketing deployment and domain cutover checklist,
see [Scaleway deployment](../docs/deployment-scaleway.md#limosa-domain-cutover).

## Header navigation

Platform and Resources use native disclosure menus, with opaque dropdown panels and viewport-constrained scrolling on small screens. Only one menu opens at a time; clicking outside or pressing Escape closes it. Escape returns focus to its trigger. Links remain available without JavaScript. Navigation styling lives in `public/style.css` and enhancement in `public/app.js`.

Screenshot capture waits for screen-specific populated content and for loading indicators to disappear before saving. A successful image response does not establish that the screenshot contains a loaded screen. Review the captured images as well as image loading in the marketing pages. Enterprise feature layouts (capability cards, outcome columns, journeys, policy diagrams and buyer tables) share responsive rules in `public/style.css`.

### Search and sharing

The build publishes canonical URLs, a sitemap at `/sitemap.xml`, and its discovery
link in `/robots.txt`. The page title and description also supply the social
preview text. After changing titles, routes, branding or the public domain, run
the marketing build followed by `node marketing/scripts/build-social.mjs` from
the repository root (requires root Playwright and Chromium). Commit the generated
1200 × 630 PNGs in `marketing/public/social/` with the HTML.

The website identifies Limosa Digital Identity Solutions as a trade name of a11n B.V. The contact page lists the company’s business details. The hosted evaluation terms live in `pages/terms.md` and are linked from the footer and demo entry points. The product displays the demo notice on the public hosted product origin.

## Markdown content and static search

Eleventy 3 builds the website from `pages/*.md` (YAML front matter and Markdown,
with Nunjucks components for layouts). Edit these sources and `templates/`, then
run `npm run build --prefix marketing`; do not edit generated HTML. Connector
pages remain generated from product manifests and releases remain authored JSON
in `releases/`, preserving their validated publishing workflow.

Every build, including watch rebuilds, writes `public/search-index.json` from the
rendered main content of every HTML page. The shared header searches this static
index in the browser, with title ranking, all-word matching, excerpts and up to
20 results. It needs JavaScript and HTTP hosting but no search API, database or
external search service. Search result URLs point directly to generated HTML
files, so they also work without clean-URL rewrite rules. Upload the index along
with the HTML and existing public assets. Ordinary navigation still uses the
existing clean URLs and hosting route configuration.

Release news is rendered at build time instead of fetched from `/api/updates`.
After running the release publisher, rebuild the site; the watcher also watches
the generated feed. Contact submissions still require the inquiry backend.

Run `node --test marketing/test-search.mjs` for browser checks against a plain
static file server (requires the root Playwright dependency and Chromium).
`npm test --prefix marketing` checks index coverage and clean reproducible builds
alongside route and inquiry tests.

### Front-page and search presentation

`homePage: true` in the front-page Markdown loads `public/home.css` and omits
repeated section labels from shared components. Keep front-page refinements in
that stylesheet; shared navigation and search live in `public/style.css`.
The header keeps search alongside the brand and demo action, with a full-width
field on phones. Search results show page context and highlighted matching words.
Ctrl+K (Command+K on macOS) focuses search; Up/Down moves between the field and
results, Enter follows a focused result, and Escape closes the results.

### Crawlers and agents

All public page content and release news are rendered HTML. The Resources page
contains a build-time directory at `/resources#site-directory`, with ordinary
links and descriptions for every page and integration guide. The footer links
to this directory. The XML sitemap continues to list canonical page URLs, and
`robots.txt` allows public content while excluding `/api/`.

Every build also generates these public static discovery files:

| Resource | Purpose |
| --- | --- |
| `/search-index.json` | Full-text JSON array; `url` is the generated HTML path, `canonicalUrl` is the absolute citation URL, plus `title`, `description`, `language` and `text` |
| `/search-manifest.json` | Schema version, file locations, page count, scope and exact query/ranking rules |
| `/search-index.schema.json` | JSON Schema for index version 1 |
| `/llms.txt` | Optional agent-oriented guide and complete list of canonical page links |
| `/site-search.mjs` | Dependency-free ES module used by the browser and reusable by agents |

HTML head links advertise the search manifest and agent guide, including on the
standalone statement page. `llms.txt` is an optional discovery convention; it is
not a prerequisite for indexing or a promise of search-engine support. Ordinary
HTML links, visible text, canonical metadata and the sitemap remain the crawler
interface. See [Google's AI search guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide).

An agent can fetch the index once and search locally. Download the matching
module and import `searchPages(entries, query, {limit: 20})`; results preserve all
entry fields and add a numeric `score`. The UI uses this same function, with all
matches counted before displaying the first 20. Matching trims and normalizes
Unicode/case, truncates to 200 characters, requires every whitespace-separated
term in the title or main text, and prioritizes title matches. Use `canonicalUrl`
for citations and `url` for static hosts without clean-URL rewrite rules.

From the repository, return those results as JSON without a browser:

```sh
node marketing/scripts/search-site.mjs "access reviews"
```

No HTTP query endpoint, dynamic search server or API key is needed. Publish these
files together with the HTML, stylesheet and browser assets. The public index
contains marketing pages only, never private application or tenant data. Tests
verify directory coverage without JavaScript, content types, browser/CLI ranking
parity, deterministic rebuilds and custom-origin URLs. Indexing and visibility
by external search services require separate live verification after deployment.

### Open source and issue reporting

The shared navigation links directly to the repository configured in `site.config.json`. Home, platform, architecture, evaluation and resources explain the AGPL-licensed source and its practical benefits. Resources and contact direct bugs and feature requests to GitHub Issues; security concerns follow the repository security policy. Repository, issues, license and security-policy links use the shared site-config resolver.
