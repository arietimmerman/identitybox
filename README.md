<p align="center">
  <img src="marketing/public/brand/icon-192.png" width="112" height="112" alt="Limosa bird logo">
</p>

<h1 align="center">Limosa Identitybox</h1>

<p align="center">Identity governance, from access requests to verified changes.</p>

<p align="center">
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1e4668" alt="License: AGPL-3.0-only"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-22%2B-43853d?logo=nodedotjs&amp;logoColor=white" alt="Node.js 22 or later"></a>
  <a href="compose.yaml"><img src="https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&amp;logoColor=white" alt="PostgreSQL 17"></a>
</p>

<p align="center">
  <a href="https://identity.limosa.io/9f1f5df3-0fbe-4193-9ead-045c3b5494f8/"><strong>Try the public demo</strong></a> ·
  <a href="https://limosa.io">Website</a> ·
  <a href="#quick-start-local-application">Quick start</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a>
</p>

Limosa Identitybox is an open-source identity governance and administration (IGA) application. It helps you see who has access across your applications, decide who should have it, and track whether approved changes actually happened.

Connect an HR source, bring in application accounts and entitlements, and link them to people or other governed identities. Employees can request access, owners can approve it, and administrators can follow provisioning and access reviews in one place. Each organization has its own tenant, with searchable directories, configuration editors and an audit trail for access decisions.

**[Try the public demo](https://identity.limosa.io/9f1f5df3-0fbe-4193-9ead-045c3b5494f8/)**

Browse a populated Identitybox tenant with fictional data, without signing in or installing anything. The public demo is read-only.

<p align="center">
  <img src="marketing/public/screenshots/dashboard.png" width="960" alt="Identitybox administration dashboard showing identity counts, application inventory and access governance progress with synthetic demo data">
</p>

*Dashboard with fictional demo records. See the [product guide](docs/product.md) for a walkthrough.*

## Why Identitybox

- **Real multi-tenancy:** each organization has its own data, configuration, authentication and audit boundary.
- **Forkable tenants:** create independent sandboxes from an existing tenant instead of sharing a fixed set of test environments. Forks start with schedules and remote integrations disabled; copying is not anonymization. See [tenant forks](docs/tenant-forks.md).
- **AI-native operation:** configure and operate Identitybox through your own assistant using [MCP](docs/mcp.md), within the connected user's permissions.
- **API access:** automate supported governance and configuration operations through the [JSON management API](docs/api.md), with discoverable operations and schemas.
- **Transformation scripts:** combine built-in attribute transforms with custom JavaScript for identity and provisioning mappings, executed in an isolated runtime with enforced limits. See [transforms](docs/transforms.md).

## What the product does

- Connect applications through CSV, Microsoft Entra ID, SCIM and configurable web services; aggregate inventory and correlate accounts to identities.
- Configure identity types, attributes, mappings, transforms and lifecycle policies.
- Bundle entitlements into nested business/technical roles with manual and automatic assignments.
- Request and approve access, enforce segregation-of-duties policies, and track provisioning and manual fulfillment.
- Review access through certification campaigns, retain decision evidence, and track revocations.
- Run and monitor durable tasks, manage workgroups and ownership, and explore reports and notifications.

Identitybox tracks intended access, observed memberships, approval decisions and fulfillment separately. You can follow a request through to its outcome in the target application. Governed identities and login users are separate too: permissions within Identitybox take effect through the built-in Identitybox application's provisioned entitlements.

Read the [product guide](docs/product.md) for the domain model and a typical workflow, and the [documentation index](docs/README.md) for feature details and implementation maps.

## Technology

The frontend uses Vue 3 and Vite; the API uses NestJS and TypeORM. PostgreSQL stores tenant data, audit history and durable jobs. A separate gVisor service runs customer JavaScript with execution limits.

The design target is 100,000 identities and 1,000,000 entitlements per tenant. These numbers guide the architecture; they are not published performance benchmarks.

## Quick start: local application

You need Node.js 22+, npm and Docker Compose with access to its daemon. Compose provides PostgreSQL 17. Clone this repository and open its directory before running the commands below.

This revision requires a fresh database. Initialization rejects older Identitybox schemas without changing their data. Read [schema and scale](docs/simplification-and-scale.md) before upgrading an existing installation.

```sh
npm run setup:agent
npm run dev
```

Setup installs locked dependencies and creates `.env` only if absent. `dev` starts PostgreSQL, applies migrations, and starts the API, frontend and background worker. In a second terminal:

```sh
npm run tenant:create -- "Demo company" owner@example.com --demo
```

Open `http://localhost:5173/`, select the tenant and sign in using the supplied email. Development supports direct login; production does not. The demo uses fictional data and CSV applications without external provider credentials.

For customer JavaScript transforms and rules, install gVisor `runsc` and run `npm run dev:runner`. See [transform isolation](docs/transforms.md). Built-in transforms do not need the runner.

Detailed tenant setup, VS Code tasks, production configuration and worker operations are in [development and operations](docs/development.md).

## AI agents and hosted workspaces

AI coding agents should start with [AGENTS.md](AGENTS.md), then read the applicable instructions in the directories they change. It covers product boundaries, repository navigation, testing and safe handling of local changes. Tool-specific entry files point back to this shared guidance.

Use Node 22 and set the environment setup command to:

```sh
npm run setup:agent
```

Setup needs npm registry access. You can build and run service-independent tests without Docker, a database or external credentials. To run the application with an existing PostgreSQL service, configure `.env`, apply migrations, then run `npm run dev:services`; this command does not invoke Docker.

Follow [cloud development](docs/cloud-development.md) for hosted environment settings, native PostgreSQL setup, browser previews, disposable test databases and the gVisor boundary. To use the application in a preview, start its API, database and worker as well.

## Repository map

| Location | Responsibility |
| --- | --- |
| [apps/web](apps/web/README.md) | Vue 3/Vite frontend; app shell, domain features, reusable controls |
| [apps/api](apps/api/README.md) | NestJS/TypeORM API; domain services, JSON/MCP adapters and PostgreSQL worker |
| `apps/transform-runner` | Separate service executing customer JavaScript in gVisor containers |
| `database/init.sql` | Development PostgreSQL application-role bootstrap |
| `scripts/` | Setup and local service lifecycle commands |
| [docs](docs/README.md) | Product, feature designs and operational guidance |
| [AGENTS.md](AGENTS.md) | Agent instructions, invariants and verification expectations |

Management traffic uses `/api/v1`, authentication uses `/auth`, and MCP uses Streamable HTTP at `/mcp/{tenantId}` with automatic OAuth registration and login. Every signed-in user can copy the URL from **Connect AI / MCP**. See [MCP setup](docs/mcp.md). PostgreSQL stores domain records, audit history and durable jobs; no Redis is required.

## Validation

```sh
npm run build
npm test                 # routine service-independent checks; target <60 seconds
npm run test:full        # exceptional database/live-runtime/scale validation
npm run format:check -w @identitybox/api
npm run format:check -w @identitybox/web
```

The quick suite uses cached TypeScript emission; `npm run build` remains the type-checking gate. API test files retain process isolation and run with bounded concurrency. Quick runs explicitly skip database, live gVisor and scale checks even when their environment variables are set. Use focused workspace tests for the changed domain. Full validation runs database tests serially and enables million-record coverage; it is not required for every push.

Database integration tests require both `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` pointing to a disposable database. Live isolation tests require `TEST_GVISOR=1` and a configured gVisor runtime. Without these prerequisites, relevant tests skip; a passing build or service-independent suite does not establish database isolation, browser behavior or live connector correctness.

For failures, inspect `logs/api-errors.log` and correlate HTTP 5xx responses with `X-Request-Id`. See [agent guidance](AGENTS.md) for safe log handling. Never commit `.env`, credentials, production data or runtime logs.

## Contributing

Bug reports, documentation fixes and code contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup and testing expectations. Report vulnerabilities privately through [SECURITY.md](SECURITY.md). Use fictional data in examples and screenshots.

## License

Limosa Identitybox is licensed under [AGPL-3.0-only](LICENSE.md).
Copyright (C) 2026 a11n B.V. See [licensing and commercial support](docs/licensing/README.md)
for attribution, source-sharing obligations and commercial licensing contact.

Third-party components retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md). For a clean, scanned source export
without private files or historical deployment metadata, follow
[publication preparation](docs/open-source-publication.md).

Deployment is opt-in and manual. The marketing-feed workflow also requires the
`ENABLE_MARKETING_UPDATES=true` repository variable before it can write a feed
commit. No cloud credentials are required to build or run service-independent tests.
