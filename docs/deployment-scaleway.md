# Single-machine Scaleway deployment

This deployment keeps Caddy (automatic HTTPS/static frontend), PostgreSQL 16, API,
pg-boss worker, Docker and the gVisor transform supervisor on one Ubuntu 24.04
x86-64 VM. Terraform reconciles cloud resources; Ansible reconciles host state and
installs a compiled GitHub Actions release. No development servers or builds run
on the VM. Provisioning infrastructure and deploying releases are separate steps.

## Machine and budget

Choose **DEV1-S**, Paris (`fr-par-1`): 2 shared vCPU, 2 GB RAM, 20 GB local SSD
and one public IPv4. Published rates checked 2026-10-28:

| Item | Rate | 744-hour month estimate, excluding VAT |
| --- | --- | --- |
| DEV1-S | €0.00898/hour | €6.68 |
| 20 GB local SSD | €0.000049/GB/hour | €0.73 |
| IPv4 | €0.005/hour | €3.72 |
| Total | | €11.13; about €13.47 including 21% VAT |

Sources: [compute](https://www.scaleway.com/en/pricing/virtual-instances/),
[storage](https://www.scaleway.com/en/pricing/storage/),
[network](https://www.scaleway.com/en/pricing/network/). Verify the order estimate,
local-volume support and availability before applying. Prices can change. This estimate excludes domain registration, mail delivery, CI minutes and
off-machine backup storage. Larger machines may be appropriate after measuring
your workload. No load balancer, managed
DB, Redis, registry subscription or second machine is required.

This is a small, low-traffic deployment with no high availability. It is not a
validated capacity target for 100,000 identities or 1,000,000 entitlements. Shared
CPU, 2 GB RAM and one disk require workload measurement before promising scale.

## Create infrastructure with the Scaleway CLI

The optional CLI provisioning path uses `provision.py` with authenticated `scw`:

```sh
python3 deploy/scaleway/provision.py --state-dir /secure/path/limosa-production \
  --dns-zone example.com --dns-name identity
```

Keep this private state directory securely: it contains deployment keys and a
non-secret resource manifest. The script reconciles its named VM, firewall, key
and the explicitly selected A record in an existing DNS zone you control. It refuses to adopt
an unrelated VM or rotate an existing key. It creates a pinned SSH host key via
cloud-init so initial SSH verification does not depend on trusting network scans.
The provider restricts DEV1-S local disks to 20 GB; no additional volume is needed.
Run the same command with the same state directory to reconcile again.
Do not subsequently apply Terraform against these CLI-created resources without
first importing their IDs into Terraform state.

## Alternative: create infrastructure with Terraform

Install Terraform >=1.6, configure Scaleway credentials through `SCW_ACCESS_KEY`,
`SCW_SECRET_KEY`, `SCW_DEFAULT_PROJECT_ID` (do not put secrets in committed files).
Create a dedicated SSH key for the GitHub production environment. From
`deploy/scaleway`:

```sh
terraform init
terraform fmt
terraform validate
terraform plan -var 'ssh_public_key=ssh-ed25519 YOUR_PUBLIC_KEY' -out deployment.tfplan
terraform apply deployment.tfplan
terraform output -raw ipv4
```

Configure a durable encrypted Terraform backend before team/CI use; retain state
and commit the generated provider lockfile. Repeated apply uses the same state
and reconciles resources. Do not run fresh state for an existing machine; import
existing resources. Instance destruction is protected and the root volume is
retained. Terraform does not buy anything until apply. Security-group ingress is
SSH, HTTP and HTTPS only; PostgreSQL, API and runner bind loopback. SSH is open to
GitHub hosted runner IPs (all IPv4); use key authentication and restrict SSH to a
fixed runner CIDR if you have a runner with a stable address.

Set DNS A for your domain to the output IP. Do not add an AAAA record unless IPv6
routing/firewall is deliberately configured. Verify the host SSH fingerprint
through Scaleway's console before recording it in GitHub; do not trust an
unverified `ssh-keyscan` result.

## GitHub production environment

Create environment `production` with these repository/environment variables:

- `DEPLOY_HOST`: the VM IPv4 address.
- `DEPLOY_DOMAIN`: a public DNS hostname, without scheme or path.
- `MAIL_MAILER=scaleway`, `MAIL_FROM_ADDRESS=support@example.com`, `MAIL_FROM_NAME=Limosa Identitybox`.

Secrets:

- `MANAGER_GOOGLE_CLIENT_ID`, `MANAGER_GOOGLE_CLIENT_SECRET`, `MANAGER_GITHUB_CLIENT_ID`, `MANAGER_GITHUB_CLIENT_SECRET`: tenant-manager social login credentials. Deployment writes these only to the API environment. Register callbacks at `https://identity.example.com/manager/google/callback` and `https://identity.example.com/manager/github/callback`.

- `SCALEWAY_DSN`: dedicated transactional-email API credential; see [email delivery](email.md).

- `DEPLOY_SSH_KEY`: dedicated private SSH key matching the Terraform public key.
- `DEPLOY_KNOWN_HOSTS`: pinned SSH known_hosts entry for the IP.
- `IDENTITYBOX_RUNTIME_SECRETS`: encrypted-at-rest GitHub backup of the generated runtime JSON. It seeds a new host only; existing host keys are preserved.
- `SCW_RESOURCES` (environment variable): non-secret resource IDs for recovery; it is not a Scaleway API credential.

This revision has a fresh-install baseline. Existing installations must either
switch to a separate empty database or explicitly authorize erasing existing data.
For an authorized reset, select `reset_database` in the manual deployment workflow.
Automatic deployments from `main` always leave reset disabled.
It defaults to false. Deployment stops the services, saves a restricted database
dump and checks its archive catalog before replacing the application database,
including its job queue, and installing the fresh schema. Runtime secrets are
preserved. This deletes every existing tenant and login session; create new tenants
through the tenant manager afterward. A repeated run with reset selected erases
the database again. Normal deployments never drop or rewrite an old schema.

Run the full root `npm test` suite locally and fix failures before pushing. Report
database and external-runtime skips. The deployment workflow does not run tests.
Pushing to `main` automatically starts **Deploy Scaleway**. The manual workflow remains
available for an explicit release or database reset. CI installs
locked dependencies, builds, prunes development dependencies, builds the
sandbox image and transfers the release over verified SSH. Deployment runs as
root: the key and workflow are production administration credentials. Protect the
branch and environment. The app and worker run as an unprivileged service user;
only the trusted runner user has Docker access (equivalent to host root). Customer
code executes in disposable gVisor containers, never in the supervisor process.

Ansible generates `/etc/identitybox/secrets.json` once and preserves it across
runs. Back it up securely: losing its encryption key loses access to encrypted
connector credentials. Per-service root-readable environment files keep admin DB
credentials out of runtime services. `identitybox_app` is explicitly non-superuser
and NOBYPASSRLS; the worker queue role owns only `identitybox_jobs`. Only the
migration CLI receives the administrative credential. Queue schema initialization
uses its worker owner with temporary database CREATE permission; an Ansible
`always` step revokes that permission even if initialization fails.

For local deployment (same procedure as CI):

```sh
python3 -m pip install -r deploy/scaleway/requirements.txt
ansible-playbook -i 'VM_IPV4,' -u root deploy/scaleway/site.yml --extra-vars @deploy-vars.json
```

`deploy-vars.json` supplies `domain`, full 40-character `release_id`, absolute
local `artifact` path and the two magic-link settings. The tar archive has one
root directory named after that release ID, as built in the workflow. Keep this
JSON outside version control. This playbook owns Docker configuration and Caddy
configuration on a dedicated host.

## Automatic Entra workload federation deployment

Every release automatically reconciles the built-in workload identity issuer. Ansible backfills
an RSA-3072 signing key into the persistent runtime secrets on existing hosts and preserves that
key on later runs. API and worker receive the same key through their restricted environment
files; the transform runner does not. No new GitHub secret, environment variable, manual SSH
step, token file or renewal timer is required for this mode. Keep the updated persistent secrets
in your disaster-recovery backup just like the encryption key.

The existing `/auth/*` reverse proxy publishes discovery and JWKS. Ansible checks both local
endpoints and the workflow validates the public HTTPS documents, issuer and public RSA keys.
A missing key or inaccessible issuer causes deployment verification to fail. The Entra connector
shows each tenant's issuer, subject and audience. An Entra app administrator configures that
trust and Graph permissions in their own directory; deployment does not modify customer Entra
registrations. See [federation setup](external-credentials.md#entra-workload-identity-federation).
Deployments are manually dispatched through GitHub Actions, including federation
infrastructure reconciliation. Pushing to `main` alone does not deploy.

## Resource choices and operations

The API and worker each have a 256 MB V8 heap, 320 MB soft and 384 MB hard service
memory limits; the trusted supervisor has a 96 MB heap/160 MB service limit.
PostgreSQL uses 128 MB shared buffers, 2 MB work_mem, 40 connections and no parallel
query workers. Native processes avoid an extra container network/database layer.
One transform sandbox runs at a time (`TRANSFORM_MAX_CONCURRENT=1`); existing
per-tenant admission, bounded payloads, execution/memory/PID limits and retry
semantics remain. Other installations default to eight concurrent sandboxes.
Caddy serves prebuilt files with compression. Two GB emergency swap protects
against transient spikes; it does not increase sustainable throughput. Logs and
journals are bounded. No unsafe PostgreSQL durability settings are disabled.

Repeated Ansible runs converge configuration and preserve database/secrets. A
release deployment intentionally drains/stops services and restarts them even
when reapplying the same commit. Migrations run before switching the release;
TypeORM records already-applied migrations. Release extraction, sandbox image loading,
environment rendering and Caddy configuration validation finish while the previous
services are still running. Preparation failures therefore do not deliberately stop
the running release. Caddy reloads configuration without restarting, keeping static
serving and existing connections available.

There is still an API/job maintenance outage during service shutdown, the consistent
backup, migrations, queue initialization and service startup. The backup stays after
shutdown so it includes the final writes before migration; migrations are not assumed
to be backward compatible. This is not a zero-downtime or rolling deployment.
Pre-migration database dumps are stored root-only under
`/var/backups/identitybox`. Failure stops the workflow; do not automatically revert
code after a potentially incompatible migration. Inspect journal/migration errors,
then deploy a forward fix or restore a verified dump with compatible code.

First tenant creation: run the compiled `apps/api/dist/cli.js tenant:create`
command from the current release with an administrative environment (the root-only
secret file has the password), supplying organization name, owner email and
`--no-demo`. Do not expose credentials in process arguments or console history.

Checks performed by deployment: gVisor supervisor preflight and authenticated
runner health, API listening socket, active systemd processes, public HTTPS
frontend and the database-backed tenant landing page linked from marketing. These do not prove login delivery, connector calls or end-to-end job
completion. After first deployment test login, tenant isolation, aggregation and
a custom transform from the application. Inspect `systemctl status
identitybox-api identitybox-worker identitybox-runner`, `journalctl -u
identitybox-worker` and `/var/log/identitybox/api-errors.log` for failures.

Monitor `free -m`, `vmstat`, `df -h` and PostgreSQL connections during real imports.
The single-volume host checks free space every minute. Below 2 GiB the disk guard
writes a warning to the system journal. Below 512 MiB it releases a preallocated
512 MiB file to give PostgreSQL room to write WAL. It rearms the reserve once at
least 2 GiB is free. The PostgreSQL cluster unit retries an unexpected failure
after 60 seconds. Use systemctl for deliberate cluster stops. Inspect `journalctl -u identitybox-disk-guard.service` and
`systemctl list-timers identitybox-disk-guard.timer`. Warnings are local.
Deployments require 3 GiB available before release extraction and the current
database size plus 1 GiB before stopping services for backup. The backup is
written once and published by rename after a successful dump and catalog check.
Release archives store compressed sandbox images. Byte-identical application and dependency
files with matching permissions, ownership, names and extended attributes share
storage across immutable releases. Always build a new release to change a dependency.

Retain only required old releases, unused sandbox images and database dumps;
these are not automatically deleted, to preserve recovery options. Disk growth
requires operator attention. Copy backups and secrets off the VM and test a
restore before relying on the deployment: same-machine dumps do not survive a
machine/disk loss. Configure scheduled off-machine backups separately within your
budget. OS security updates/reboots and package upgrades require maintenance.

## Operator-owned deployment state

Keep server IDs, addresses, SSH host keys, inventories and resource manifests in
private deployment state, not in this repository. Configure the `production`
environment with your own host and domain. Import existing resources explicitly
before switching provisioning tools; never apply the Terraform example against
resources it does not manage.

The deployment workflow is manual-only. Set repository variable
`ENABLE_SCALEWAY_DEPLOY=true` and configure protected environment `production`
before dispatching it. Forks do not deploy automatically. Run the full root
`npm test` suite before a release, with database/isolation prerequisites as
appropriate; the deployment workflow does not substitute for those checks.

## Identitybox domain cutover

| Purpose | Prepared address |
| --- | --- |
| Marketing and inquiries | `https://limosa.io` |
| Marketing alias | `https://www.limosa.io` (redirects to apex) |
| Application, manager sign-in and tenant pages | `https://identity.limosa.io` |
| Previous application address | `http(s)://identitybox.scim.dev` (308 redirect to the application) |
| Public MCP entry point | `https://identity.limosa.io/mcp` |

The `production` environment uses `DEPLOY_DOMAIN=identity.limosa.io` and
`MARKETING_DOMAIN=limosa.io`. `DEPLOY_HOST` stays on the existing server. The DNS
zone uses apex and `identity` A records for that host and a `www` CNAME to
`limosa.io.`. The initial record TTL is 300 seconds. DNS configuration alone does
not start the new HTTPS sites.

Set `DEPLOY_LEGACY_DOMAIN=identitybox.scim.dev` in the production environment.
Both HTTP and HTTPS redirect directly to `https://identity.limosa.io`, preserving
the path and query string. Status 308 preserves the method and body for clients
that follow redirects. Keep the old hostname's DNS pointed at the server so Caddy
can renew its TLS certificate. The workflow checks both schemes with GET and POST.

The workflow builds marketing pages with both origins, packages only public
assets, the server and release feed, and deploys the site with the application.
Caddy handles TLS for all three names. Marketing listens only on loopback port
3090, runs as `identitybox-marketing`, and stores inquiries under
`/var/lib/identitybox-marketing` with mode 0700. Configure the monitored inbox in the production variable `MARKETING_CONTACT_TO`
and a dedicated send-only credential in the secret `MARKETING_SCALEWAY_DSN`.
Marketing uses the verified `MAIL_FROM_ADDRESS` and runs separately from the product database and OAuth credentials. Include this directory in private backups.
Do not install `marketing/deploy/Caddyfile` over the combined application Caddyfile;
the standalone Compose deployment is an alternative for a separate host.

Before dispatching the prepared release:

1. Register `https://identity.limosa.io/manager/google/callback` and
   `https://identity.limosa.io/manager/github/callback` with the existing OAuth
   applications. These provider configurations are separate from repository and
   GitHub environment variables and have not been changed by this preparation.
2. Update external workload federation trust: the built-in issuer derives from
   `APP_ORIGIN` and becomes `https://identity.limosa.io/auth/workload`. Coordinate
   Entra or other provider trust changes before switching; retaining the signing
   key alone does not preserve the old issuer. Reconnect MCP clients to the new
   origin and reauthenticate browser sessions. Old links/clients are not migrated
   automatically. The old hostname redirects browser navigation, but does not
   migrate origin-scoped cookies, OAuth registrations or federation trust. API/MCP
   clients may not follow redirects or forward authorization across origins;
   update their configured URLs explicitly.
3. Run the full root tests before pushing. Set `ENABLE_SCALEWAY_DEPLOY=true` only
   when ready, dispatch manually with `reset_database=false`, and preserve the
   existing database and runtime secrets. This preparation does not deploy.
4. Verify TLS, manager sign-in, mail links, the published demo, OAuth/MCP consent,
   workload federation and the marketing inquiry endpoint after deployment.
   Confirm the demo is still published before distributing its new URL.

Email sender configuration remains unchanged; DNS for a new mail sender requires
separate verification. No MX, SPF, DKIM or DMARC records are inferred or replaced.

## Optional release-line hosting

The release bundle includes the operator tools under `deploy/tenants`. Shared hosting remains the default. See [Production hosting](tenant-hosting.md) for one-time setup, published lines, maintenance and staged tenant transfers. Building/registering images and provisioning line databases are explicit operator steps; an application deployment does not enable or provision them automatically.

Compact release lines reuse their API context for durable background jobs. The
small-host PostgreSQL configuration allows 60 connections, leaving room for the
shared installation, two compact line pools and operator maintenance. This is
connection headroom, not a throughput or memory-capacity guarantee; monitor real
workloads before adding further lines. See [runtime modes](tenant-hosting.md#compact-runtimes-and-mode-changes).
