# Core identity governance model

For the current schema review, integrity improvements and proposed next steps, see [data model evolution](data-model-evolution.md).

This document records the original persistence model and its design rationale, not the current product scope. Identitybox now includes governance screens, requests and approvals, provisioning, certification and lifecycle processing. Start with the [product guide](product.md) and [documentation index](README.md) for current behavior.

Governance roles express intended access. A role that contains built-in Identitybox platform entitlements can lead to administrative permissions only after those entitlements are provisioned to the linked login account; role membership alone is not the runtime permission check.

## Design and research

The model distinguishes the governed subject, its application accounts, the access catalog, intended access, and observed access. This is a synthesis of established patterns, not a claim that there is one universal IGA schema:

- [SCIM core schema, RFC 7643](https://datatracker.ietf.org/doc/html/rfc7643) distinguishes stable resource identifiers, external identifiers, groups, roles and entitlements. SCIM is an interchange schema, not a complete governance database. Email and usernames are mutable attributes, not correlation keys.
- [NIST RBAC](https://csrc.nist.gov/Projects/role-based-access-control/faqs) describes user-role and permission-role assignments and role hierarchies. Our role inclusion graph follows that pattern; direct authorization assignments are a deliberate IGA extension beyond strict RBAC.
- [midPoint assignments and inducements](https://docs.evolveum.com/midpoint/reference/master/roles-policies/roles/assignment/assignment-vs-inducement/) separates direct assignments from what roles confer on their assignees. This motivates separate assignment and role-composition records.
- [SailPoint access concepts](https://documentation.sailpoint.com/saas/help/access/index.html) distinguish accounts, entitlements, bundles and roles. [Access profiles](https://documentation.sailpoint.com/saas/help/access/access-profiles.html) also show why multiple accounts and account selection matter. We initially represent bundles using technical roles rather than introducing a separate access-profile entity.

## Entities

| Model | Meaning |
| --- | --- |
| Identity | Governed subject of a tenant-configured identity type. Optional manager, email, lifecycle state and source-scoped external ID. Separate from login `users` and OIDC `external_identities`. |
| IdentityType | Tenant-defined classification with a stable key; Human exists by default. Can represent non-human identities, contingent workers or other categories. |
| IdentityAttributeDefinition | Definition of a custom attribute scoped to a tenant and identity type. |
| IdentityAttributeMapping | Versioned application-to-identity mapping rules scoped to a tenant, identity type and source application. |
| Application | One governed application instance / access namespace, with optional accountable identity owner. Production and sandbox are separate instances. |
| Account | Application-local account, identified by the application's stable external ID. Nullable identity supports discovery before correlation. Multiple accounts per identity/application are allowed. Personal, shared and service account kinds are supported. |
| Authorization | An application entitlement: group, permission, application role, license, etc. `kind` is extensible; `(application, kind, externalId)` identifies it. Optional owner and privileged flag support later reviews. |
| Role | Business or technical bundle, with lifecycle status, description and optional owner. A role can include other roles and authorizations from multiple applications. |
| RoleInclusion | Directed edge: `roleId` includes `includedRoleId`, so assignees of the former inherit the latter's access. Multiple parents are allowed; cycles are rejected. |
| RoleAuthorization | An authorization conferred by a role. |
| RoleAssignment | Intended role access for an identity, with source, reason, validity interval and revocation status. |
| AuthorizationAssignment | Intended direct entitlement access for an identity, with the same provenance and validity fields. |
| AccountAuthorization | Current observed account-entitlement membership, with observation time and source. Both ends must belong to the same application. Historical changes are retained in audit events. |

```mermaid
erDiagram
    Identity o|--o{ Account : correlates
    Application ||--o{ Account : contains
    Application ||--o{ Authorization : defines
    Identity ||--o{ RoleAssignment : receives
    Role ||--o{ RoleAssignment : assigned
    Role ||--o{ RoleInclusion : includes
    Role ||--o{ RoleInclusion : includedBy
    Role ||--o{ RoleAuthorization : grants
    Authorization ||--o{ RoleAuthorization : bundled
    Identity ||--o{ AuthorizationAssignment : receives
    Authorization ||--o{ AuthorizationAssignment : assigned
    Account ||--o{ AccountAuthorization : observed
    Authorization ||--o{ AccountAuthorization : observed
```

## Semantics and boundaries

An assignment is intended access, not evidence of successful provisioning or approval. An observed entitlement is evidence of access, not evidence that access was authorized. Neither kind of record automatically creates the other. This permits future detection of missing and excessive access.

An assignment is effective only when active and `validFrom <= evaluationTime < validUntil` (or without an end). Future evaluation must also apply identity, role and application lifecycle policy. Multiple assignment records for the same subject and target are intentional: independent reasons can coexist, and revoking one must not erase another. Derived role membership is not copied into direct assignments. No access evaluator is implemented yet.

For example: Alice is assigned Finance Analyst; that role includes Finance Reader, which grants ERP Read Ledger. Alice's ERP account may have an observed Read Ledger membership. The assignment expresses intent; the account membership expresses reality. Removing the assignment must not claim that the application access has already disappeared.

`Account.identityId` denotes the correlated subject, not every user of a shared credential. Multi-owner custody and shared-account usage require explicit future relationships. Username and email are not unique. Source external IDs are case-sensitive and application-scoped. A single identity source reference is supported initially; multi-source correlation needs a separate source-link model later.

All new tables inherit tenant IDs, immutable record IDs, timestamps and versions. Composite foreign keys prevent cross-tenant references even for privileged database writers. Row-level security and audit triggers follow the existing foundation. The application uses explicit foreign-key ID fields rather than implicit ORM cascades. Referenced records cannot be deleted until their relationships are explicitly handled; archive identities/catalog records and revoke assignments to retain their meaning.

Role graph writes use exclusive tenant-scoped transaction locks acquired before affected reads. Certification capture uses the shared form of the same lock. READ COMMITTED is required for graph writes; different tenants do not share a table lock. The manager reference rejects self-management but does not enforce an organizational hierarchy.

JSON attributes hold non-secret source-specific data and are audited. Do not put passwords, connector tokens or sensitive authentication material in them. Connector configuration belongs in a separate secret-handling subsystem.

## Supported capabilities and initialization

Connectors, ordered correlation, access requests, approvals, provisioning, certification and separation of duties are implemented. Consult [product](product.md) and the domain guides for current behavior. Requests, approvals, intended assignments, observed access and provisioning outcomes remain distinct.

Initialize an empty database using the fresh-install baseline. Existing schemas are refused without modification; see [supported schema and scale](simplification-and-scale.md). System data is separate from demo data.

Run `npm test` with both `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` pointed at a disposable PostgreSQL database initialized with `database/init.sql`. Governance tests verify ORM persistence, tenant isolation, cross-application rejection, duplicate external IDs, assignment validity, graph cycles, audit provenance and record versioning.

## Flexible attributes

Identity, Account and Authorization each use an `attributes jsonb NOT NULL DEFAULT '{}'` column. TypeORM maps it directly to a JavaScript object through `@Column({ type: 'jsonb' })`; no separate table row or SQL column is needed for each value. Objects and arrays can be nested. These columns have no JSON/GIN indexes. Add targeted indexes only when a real filtering or correlation requirement justifies them. PostgreSQL can still query unindexed JSON, with a scan.

- **Account.attributes** is the complete attribute object from the latest full external-source observation, including source fields also mapped to normalized columns. Future connectors should replace this object on a full refresh so removed fields disappear. Delta events require explicit connector-specific merge/removal semantics. Preserve nested values; do not flatten arbitrary source keys. `externalId`, application/identity relationships, username and lifecycle fields remain normalized for core application behavior.
- **Authorization.attributes** holds extensible source entitlement attributes under the same JSON storage approach.
- **Identity.attributes** holds configured identity values. `IdentityAttributeDefinition` stores the identity-type-local key, display name, description, data type (`string`, `number`, `boolean`, `object`), required flag and multi-valued flag. Definitions describe top-level custom keys; `object` permits arbitrary nested JSON. Core relational fields remain separate. Different identity types can define the same key differently.

For example, a tenant can define `department` as a required string and `skills` as an optional multi-valued string. Identity values then look like `{"department":"Engineering","skills":["SQL","TypeScript"]}`. Definitions are tenant-isolated, versioned and audited. No automatic index is created for a definition.

`replaceIdentityAttributes` locks the identity, validates against its tenant and identity type's definitions, and replaces values using the existing transaction manager inside `TenantContext.run`. Unknown keys, wrong types and missing required values are rejected. Optional values may be missing or null; required strings and arrays must be non-empty. This validation is an application helper, not a database JSON-schema constraint: direct repository/SQL writes only enforce a JSON object. Future identity write endpoints/importers must use it, and schema-edit workflows must check existing values before changing/removing definitions or making fields required. Definitions do not automatically migrate existing identity data.

The dedicated Identity configuration page now manages types, definitions and per-application mappings. The baseline stores tenant-scoped identity types, definitions and mappings. The ORM and database tests cover nested source objects, full-snapshot replacement, typed identity values and type/tenant isolation.

References: [TypeORM PostgreSQL column types](https://typeorm.io/docs/drivers/postgres/) and [PostgreSQL JSON types and indexing](https://www.postgresql.org/docs/current/datatype-json.html). JSONB preserves JSON values, not the original byte formatting, key ordering or duplicate keys. Large attribute objects also increase the size of the existing before/after audit snapshots; storage and retention need to account for that.
