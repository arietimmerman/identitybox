# Current governance data model

See [supported schema and scale](simplification-and-scale.md) for the fresh-install boundary, canonical formats and measured validation procedure.

Identities represent governed subjects. Login users carry authentication and platform permissions. Application accounts, entitlements, intended role/entitlement assignments, observed memberships, approvals and provisioning evidence remain separate domain records.

Live role/entitlement targets use explicit nullable foreign keys with an exactly-one constraint and tenant-scoped references. Shared discriminated API contracts expose target type and ID. Request items link relationally to the exact assignment rows; composite foreign keys enforce tenant, identity and target consistency. Multiple independent grants remain valid.

Variable attributes and configuration use JSON. Immutable evidence snapshots retain the facts needed to explain historical decisions. Current references use relational constraints; there is no generic entity/relationship layer.

Governance writers and certification capture coordinate through tenant-scoped transaction locks. Durable workers process bounded batches. Inventory downloads stage in PostgreSQL and publish only a complete validated generation. Historical generated target projections, assignment ID arrays and global role table locks are unsupported.

The baseline includes RLS, audit triggers, indexes and system data. Demo data is separate. There is no in-place upgrade from historical schemas. Database correctness, browser journeys, isolated execution and inventory benchmarks are validated separately; see the linked implementation report for current evidence.
