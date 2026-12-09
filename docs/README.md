# Documentation map

Start with the [repository README](../README.md), [product guide](product.md) and [agent instructions](../AGENTS.md). For changes, read the relevant domain guide and implementation together.

## Development and operation

| Guide | Use it for |
| --- | --- |
| [Open-source publication](open-source-publication.md) | Safe source export, privacy review and license approval checklist |
| [Tenant forks and public demos](tenant-forks.md) | Tenant copies, isolation, promotion and anonymous demo viewing |
| [Production hosting](tenant-hosting.md) | Operator-published release lines, pooled hosting, staged upgrades and patch maintenance |
| [Tenant manager](tenant-manager.md) | Manager login, tenant creation, session reuse and authoritative identity login |
| [Email delivery](email.md) | Native Scaleway email and deployment settings |
| [Scaleway deployment](deployment-scaleway.md) | Single-machine infrastructure, GitHub Actions, budget and recovery |
| [Cloud development](cloud-development.md) | Codex/hosted setup, Docker-free runtime, previews and test prerequisites |
| [Development and operations](development.md) | Demo tenants, authentication, workers, production and operational feature details |
| [Backend map](../apps/api/README.md) | Domain ownership, transport adapters, registries and tests |
| [Frontend map](../apps/web/README.md) | Feature folders, shared controls, navigation and browser-safe contracts |
| [Navigation](navigation.md) | Workspace organization and navigation conventions |

## Domain guides

| Area | Guides |
| --- | --- |
| Inventory and identity configuration | [Application onboarding](application-onboarding.md), [account schemas](application-account-schemas.md), [identity type governance](identity-type-governance.md) |
| Connectors and transforms | [Connector architecture](connector-architecture.md), [enterprise connector comparison](enterprise-connectors.md), [external credentials](external-credentials.md), [isolated transforms](transforms.md) |
| Administration overview | [Dashboard metrics and activity](administration-dashboard.md) |
| Access lifecycle | [Workflows and forms](access-workflows.md), [Provisioning and fulfillment](provisioning.md), [access removal](access-removal.md), [segregation of duties](segregation-of-duties.md), [certification](access-certification.md) |
| Integration and reporting | [JSON management API](api.md), [MCP](mcp.md), [reporting](reporting.md) |
| Object history | [Administrator history, persistence and scale](object-history.md) |
| Model rationale and history | [Original governance model](identity-governance-model.md), [data model evolution](data-model-evolution.md) |

The model/history documents include original scope limits and proposals. Use the product guide for orientation and current code, migrations and focused tests to establish support. Update the corresponding guide when behavior changes; distinguish implemented behavior, design targets and future work.

Current schema, compatibility removals and bounded aggregation: [Supported schema and scale](simplification-and-scale.md). Historical schema documents are design history, not upgrade instructions.
