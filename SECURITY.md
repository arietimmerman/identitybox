# Security policy

Limosa Identitybox handles identity and access information. Do not publish suspected
vulnerabilities, exploit details, credentials, tenant identifiers or customer data
in public issues, pull requests or discussions.

Use the repository's **Security → Report a vulnerability** private reporting flow.
The repository owner must enable GitHub private vulnerability reporting before
public release. If it is unavailable, ask the maintainer for a private channel
without posting the vulnerability details. Do not assume an unlisted email
address is monitored. There is no promised response-time SLA or bug bounty.

Include the affected commit/version, a minimal reproduction using synthetic data,
impact, and any workaround. Share secrets only if essential, over the agreed
private channel; rotate exposed credentials at their provider regardless of Git
cleanup. Redact logs and configuration before sharing them.

Until a supported-release policy is announced, report issues against the latest
main branch; older versions do not have a promised backport schedule.

## Operating securely

Use HTTPS and supported PostgreSQL/Node versions, separate database roles, tenant
RLS, protected deployment credentials and the documented isolated transform
runtime. Never enable development login in production. Review deployment and
backup procedures in `docs/`; a sample deployment is not a security certification.

Local development credentials in `.env.example`, Compose and test fixtures are
intentionally public, non-production defaults. Generate independent production
secrets. Never copy real customer data into test fixtures or screenshots.
