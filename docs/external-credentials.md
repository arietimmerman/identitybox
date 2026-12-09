# External connector credentials

Connector passwords, bearer tokens and OAuth client secrets can reference Azure Key Vault,
AWS Secrets Manager or Google Secret Manager. CSV API write-back uses the same mechanism.
Encrypted local credentials remain supported. This applies to connector credentials; login
identity-provider credentials continue to use their existing encrypted storage.

Create the secret in your provider first. Identitybox reads it at execution time; it does not
create, update or delete secrets in the provider. Existing secrets are not migrated automatically.

## Deployment configuration

Set `CREDENTIAL_PROVIDERS` to a JSON object in **both API and worker environments**. Each provider
alias belongs to exactly one Identitybox tenant UUID and exposes an explicit map of secret aliases.
Only these aliases may be referenced by applications. Use separate aliases for separate tenants,
and use provider IAM policies to further restrict the deployment identity. Configuration changes
require restarting API and workers. Keep `OIDC_ENCRYPTION_KEY` configured: references are encrypted
and bound to their tenant/application in the existing `application_secrets` table.

```json
{
  "production-azure": {
    "tenantId": "IDENTITYBOX-TENANT-UUID",
    "type": "azure-key-vault",
    "vaultUrl": "https://company.vault.azure.net",
    "secrets": { "hr-connector": "hr-client-secret" }
  },
  "production-aws": {
    "tenantId": "IDENTITYBOX-TENANT-UUID",
    "type": "aws-secrets-manager",
    "region": "eu-west-1",
    "secrets": { "hr-connector": "identitybox/hr-client-secret" }
  },
  "production-google": {
    "tenantId": "IDENTITYBOX-TENANT-UUID",
    "type": "google-secret-manager",
    "secrets": { "hr-connector": "projects/company/secrets/hr-client-secret/versions/latest" }
  }
}
```

Provider bootstrap credentials belong in the runtime environment, never in application configuration:

- Azure uses `DefaultAzureCredential`, supporting managed/workload identities or environment-based
  service principals. Grant secret read access, such as Key Vault Secrets User. Public Azure vault
  hostnames are supported; sovereign-cloud endpoints are not currently supported.
- AWS uses the SDK default credential chain, including workload/task/instance roles. Grant
  `secretsmanager:GetSecretValue` and `kms:Decrypt` when required. Secret IDs can be names or ARNs;
  string and UTF-8 binary payloads are supported.
- Google uses Application Default Credentials. Grant `roles/secretmanager.secretAccessor` on the
  relevant secrets. Use `versions/latest` for rotation or a numeric version to pin the value.

Each provider uses its official SDK with bounded request timeouts and no repeated SDK retries.
The existing job retry mechanism handles transient failures. Resolved values are not cached across
operations or persisted. Azure reads the current version; AWS reads AWSCURRENT; Google reads the
configured version. JSON-formatted provider payloads are passed as the full credential string;
field extraction is not supported.

## Application configuration

Open **Administration → Security & integrations → Credential providers** to manage links to
Azure Key Vault, AWS Secrets Manager and Google Secret Manager. Choose an operator-approved provider,
give it a display name, or remove its link. Provider endpoints, cloud authentication and the secret
allowlist remain deployment-owned through `CREDENTIAL_PROVIDERS`; this screen cannot grant the
runtime identity access to arbitrary vaults. If no providers are available, ask the deployment
operator to configure the tenant's vault and secret aliases in both API and worker environments.

In an application's Connection settings, choose **External secret provider**, then select a provider
and secret from the dropdowns. The same picker works for CSV write-back and additional API connections.
Only aliases are returned to the editor, never secret values. A link opens provider management in
another tab so the current application form is retained.

Apply the credential-provider-links migration before starting API and workers. Links and display names
are tenant-scoped, audited settings, guarded by tenant administrator permissions. Existing deployments
start with all their approved providers linked to preserve existing references. After the first edit,
new deployment aliases must be explicitly linked. Removing a link prevents credential resolution on
subsequent operations, including existing encrypted references; in-flight operations may finish.
Vault secrets are never deleted. Relinking the same alias restores those references. Tenant copies
start with no copied links; deployment aliases remain bound to their original tenant.

 Saving checks the reference against the deployment allowlist; the provider is contacted
when an aggregation or provisioning operation runs. The administrator does not receive secret values.

The API accepts this write-only field on application create/update:

```json
{
  "credentialReference": { "provider": "production-azure", "secret": "hr-connector" }
}
```

Send either `clientSecret` or `credentialReference`. Omit both to retain the existing credential.
To switch back to local storage, supply a new `clientSecret`. Credential values and references are
write-only and are not returned on application reads; the editor selects Keep current credential on reopening. Existing permissions for application
configuration continue to apply. Provider failures produce a generic error without SDK response
bodies or resolved values. References have the same secret/audit exclusion as local credentials.

Provider SDK documentation: [Azure](https://learn.microsoft.com/en-us/azure/key-vault/secrets/javascript-developer-guide-get-secret),
[AWS](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/secrets-manager/command/GetSecretValueCommand/),
[Google](https://docs.cloud.google.com/secret-manager/docs/access-secret-version).

## Entra workload identity federation

Entra Connection settings support **Workload identity federation (Identitybox)** with no
client secret, manually created token file, deployment allowlist or token-renewal service.
The Scaleway deployment automatically creates a persistent RSA signing key, configures the
API and worker and publishes the issuer's discovery and public keys over HTTPS. Existing
local encrypted client secrets and external secret providers remain available.

In the connector editor, enter the Entra directory and client IDs and choose the Identitybox
federation option. Copy the displayed issuer, subject identifier and audience into a federated
credential on the Entra app registration (Other issuer). Grant the required Microsoft Graph
application permissions and administrator consent. This Entra trust/consent is external
application setup; deploying Identitybox never grants itself permissions in a customer's directory.
See [Microsoft's federation trust setup](https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-create-trust).

The issuer is `https://YOUR-DEPLOYMENT/auth/workload`. Its discovery document lives at
`/auth/workload/.well-known/openid-configuration` and its public keys at `/auth/workload/jwks`.
These routes are public so Entra can validate signatures. No public endpoint issues assertions.
Assertions use RS256, audience `api://AzureADTokenExchange`, a unique token ID and a five-minute
lifetime. The subject binds the Identitybox tenant and Entra directory/client IDs:
`identitybox:tenant:TENANT-UUID:entra:DIRECTORY-UUID:CLIENT-UUID` (lowercase UUIDs).
It stays stable across connector renames and release deployments.

The API uses `workloadIdentity: "identitybox"` on an Entra connector, or
`protocol.workloadIdentity: "identitybox"` on its web-services preset. Signing requires
production tenant execution and the current tenant must match the execution context.
API and worker use `WORKLOAD_IDENTITY_SIGNING_KEY` (base64 PKCS#8 RSA private key) and a public
HTTPS `APP_ORIGIN`. Scaleway supplies these automatically; other deployment systems must
supply the same persistent key to both services. The transform runner never receives it.
Keep the updated `/etc/identitybox/secrets.json` in secure disaster-recovery backups; losing or
replacing this key changes the published public key and can interrupt federation while Entra
refreshes its key cache. Normal deployment does not rotate it.

Imports, samples, provisioning, custom HTTP overrides, account lookup and membership
verification use federation without a fallback to stored credentials. Switching to federation
removes the previously stored application credential; switching back requires a new secret.
No database migration is required. Public Azure endpoints are supported; sovereign clouds
and automatic managed-identity discovery are not implemented by this mode.

### External workload issuers

The advanced **Workload identity federation (external issuer)** option retains deployment-owned
aliases for existing workload platforms such as Kubernetes. Configure `ENTRA_WORKLOAD_IDENTITIES`
in both API and worker environments:

```json
{
  "production": {
    "tenantId": "IDENTITYBOX-TENANT-UUID",
    "directoryId": "ENTRA-DIRECTORY-UUID",
    "clientId": "ENTRA-APPLICATION-UUID",
    "tokenFile": "/var/run/secrets/entra/token"
  }
}
```

The external platform supplies and rotates the OIDC JWT file; configure its issuer, exact subject
and `api://AzureADTokenExchange` audience in the Entra federated credential. Aliases are restricted
to the configured Identitybox tenant and Entra directory/client. Tenant administrators cannot
choose file paths. Identitybox rereads a bounded JWT file for every exchange. `identitybox` is
reserved for the built-in issuer. External aliases are optional and are not needed for the
fully automated Scaleway deployment path.

### Setup through MCP or the management API

Read `connectors/entra/federation` with the directory/client UUIDs, or
`applications/:id/federation` after saving, for the **exact subject** and complete Entra
federated credential JSON. Application create/update/detail responses include this setup too.
The server derives it using the same subject function as signing; clients need not reconstruct
it. See [MCP onboarding and diagnostics](mcp.md#entra-workload-federation-onboarding).
