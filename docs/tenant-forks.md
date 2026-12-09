# Tenant forks and public demos

Tenant administrators open **Fork** in the workspace header to create a fork. **Tasks → Tenant forks** opens the same controls and progress. Copying runs in the PostgreSQL-backed worker; keep the worker running. A new tenant is unavailable until its consistent snapshot has been copied and validated. The source stays available during copying.

A fork starts as a private sandbox. It contains business records, configuration and historical evidence, with new internal object identifiers and mapped relationships. Source history is labelled in object history; copied execution records are immutable source evidence. In-flight work is not resumed, and inherited provisioning operations are excluded from automatic retries. Start new work to test behavior. Schedules start disabled. Remote applications, including CSV applications with remote write-back, start inactive.

Only the creator can initially sign in. Other copied login accounts are disabled and independently blocked from login, even if local governance processing re-enables their account. **Fork → Additional access** explicitly admits an active identity with existing platform login access and an email address. Admitted people open the tenant through the tenant manager using their own verified login. Business permissions and account eligibility still apply. Fork ownership is independent of the source, so source deletion does not revoke access to surviving forks.

## Isolation and production

Sandbox enforcement is server-side. Remote inventory, schema sampling, account lookup, provisioning, membership verification, credential resolution, tenant email and tenant identity-provider discovery are blocked. CSV inventory, local governance, reporting and the built-in Identitybox connector remain available. CSV write-back is an external operation and stays blocked. Customer JavaScript retains the existing isolated runner boundary.

**Promote to production** makes a private fork an independent production tenant. The administrator confirms the change. Remote applications, identity providers and schedules remain disabled and require explicit activation. Configure credentials for the intended production systems before enabling them. Promotion does not resume inherited work or admit copied login accounts. Historical provenance remains; merging back is unsupported.

Credentials, tokens, provider bindings, OAuth client credentials and authentication sessions are not copied. Identity-provider definitions are copied disabled without secrets. Known secret fields and static HTTP headers are removed from copied configuration. Opaque business attributes and script literals remain business data; copying is not anonymization or a general secret scanner. Review configuration and data before production use or publication.

## Public demos

Create a tenant with **Include demo data**, or prepare other data suitable for public use. In **Fork**, select **Publish as demo** and confirm that all visible business data, configuration and history are suitable for public access. Publication requires local connectors without remote write-back, external credentials, identity providers or OAuth clients. Public demos block adding external integrations until public access is stopped.

Publication through the application is restricted to the first system user, who must also be a tenant administrator. The migration records the earliest existing user (creation time, then ID); fresh installations record the first inserted user. This identity is permanent and deletion does not transfer the privilege. Other administrators can still stop public access.

An operator with administrative database credentials can publish using `cd apps/api && npx ts-node src/cli.ts tenant:publish-demo <tenant-id> <admin-user-id>`. This preserves tenant administrator validation, integration checks and lifecycle auditing. Including demo data at creation does not publish a tenant. Apply the demo-publisher migration before deploying this change.

Share the normal tenant URL. Visitors can browse without signing in. The API permits only an explicit list of read operations; database transactions for anonymous browsing are read-only. Search, filters and report queries remain available. Anonymous requests are rate-limited. Visitors with an ordinary non-administrator tenant login also browse as read-only demo visitors; authorized tenant administrators can maintain the demo.

Public demo URLs include the demo name, a demo description, their own canonical URL,
Open Graph metadata and a Twitter large-image card in the initial HTML, without
requiring JavaScript. The preview uses the shared 1200 × 630 Identitybox brand image,
not tenant records or screenshots. The production proxy routes tenant entry URLs
to the API, which reads the built frontend shell and checks current publication
status using the restricted `public_demo` function. `APP_ORIGIN` supplies absolute
URLs. Private or unpublished tenants receive only the generic site metadata.
Responses are not cached by the server; social platforms may retain previews and
need their link inspector to refresh a previously shared URL. Local Vite development
continues to serve its generic HTML shell; use the production build and proxy to
verify social previews.

When a visitor submits a change, **Make this your workspace** asks them to sign in. After manager login they choose a fresh empty tenant or a private sandbox fork of the demo. Copies appear in the tenant manager with progress. Opening the copy restores safe directory navigation and maps internal ID filters; it never replays the original mutation. The public-demo continuation is stored for 30 minutes in the browser, including across tabs for email login links. It contains navigation context only, not credentials.

**Stop public access** changes a demo into a private sandbox immediately. A public demo must first be made private before a fork can be promoted.

## Operations and maintenance

Apply the registered tenant-lifecycle migration before deploying API and worker changes. API and worker use the restricted application database role; narrowly scoped database functions perform copying and lifecycle changes. Copy requests are idempotent, limited to one concurrent copy per creator, and recheck source authorization when executed. Claims use leases and recover after worker interruption. A copy attempt uses a repeatable-read transaction with a 30-minute statement limit; failed attempts publish no partial tenant. Failures are visible in the tenant list, with database diagnostics identifying the operation.

Copying uses database-side operations without loading an entire tenant into application memory. It holds a database snapshot and deferred foreign-key checks until completion; large-tenant runtime and database-memory requirements must be measured in the deployment environment. No performance guarantee for million-row tenants is implied by the integration tests.

The migration contains a versioned copy-policy snapshot and checks every tenant table. Its schema fingerprint blocks copying after unreviewed schema changes. Future migrations that change tenant-owned columns must update the copy implementation and fingerprint deliberately. Registered ID references are remapped; opaque attribute values and code are preserved rather than rewritten as text.

Forks do not expire automatically. **Delete this fork** requires its name, immediately disables access and schedules a durable purge. It deletes that tenant only. Descendant forks and their independent manager access survive. Production forks are also deletable through this action, so review the tenant name carefully.

Production mode and release-line hosting are separate. The **Production** header action requests a published release line when hosting is configured; see [Production hosting](tenant-hosting.md). Fork promotion alone continues to use shared hosting.
