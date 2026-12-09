# Management API

Identitybox exposes native JSON at `/api/v1`. The UI, direct HTTP callers and AI agents use the same canonical method/path and domain handler for a task. Authentication remains under `/auth`; the MCP transport remains at `/mcp`. SCIM management endpoints, schemas, filters, patch envelopes and persisted protocol-operation snapshots have been removed. There is no compatibility adapter. The outbound SCIM connector still integrates with external SCIM systems.

## OpenAPI specification

In the signed-in workspace header, open **API & AI connections** →
**API documentation (OpenAPI)** to view, copy or open the specification URL.
The adjacent **AI assistant (MCP)** tab provides the separate tenant-specific
AI connection URL.

Download **`GET /api/openapi.json`** from the API origin. This public, read-only
endpoint serves an OpenAPI 3.1.1 document generated at startup from the actual
management route registry; it contains no tenant data and needs no credentials.
Management operations still require authentication and their existing permissions.
Import the JSON into an OpenAPI-compatible client and select your deployment origin.
The server URL `/` is relative to the origin serving the document.

A portable [OpenAPI JSON document](openapi.json) is also included in this repository.
Regenerate it after changing routes or request schemas:

```sh
npm run openapi:generate -w @identitybox/api
# Optional output path (relative to apps/api):
npm run openapi:generate -w @identitybox/api -- /tmp/identitybox-openapi.json
```

Generation requires installed dependencies but no database, tenant, credentials or
running services. The live endpoint always uses the running code's registry;
regenerate the repository copy when changing contracts. The document covers all
registered `/api/v1` operations and operation discovery. It includes request bodies,
query and path parameters, available validation constraints, permission hints,
bearer authentication, the tenant header, status codes and guidance for pagination,
concurrency and background jobs. Authentication/OIDC and MCP transport endpoints
are outside this management API specification; OAuth setup is documented below.

Success response types are not declared in the current registry, so their JSON
schemas are deliberately unconstrained rather than inferred from database entities.
Some nested configuration objects and manually validated query parameters have
additional domain constraints. Use domain documentation for those rules. The
specification does not promise generated clients have fully typed responses.

## Discover and execute

Send `Authorization: Bearer <token>`, `X-Tenant-Id: <tenant UUID>` and `Content-Type: application/json` (for bodies).

`GET /api/v1/operations?search=roles&offset=0&limit=50` returns `{items,total,offset,limit}`. Each item contains a stable method/path-based `operationId`, HTTP `method`, canonical `path`, required path `parameters`, `inputSchema` and `querySchema`. Use `operationId` to retrieve one definition; page through discovery with `offset` and `limit` (maximum 200). Discovery describes contracts, not access grants. DTO schemas describe top-level native JSON fields and validation constraints; domain-specific configuration objects retain their feature-specific validation.

For example, create a role:

```http
POST /api/v1/roles
Content-Type: application/json
Authorization: Bearer <token>
X-Tenant-Id: <tenant UUID>

{"name":"Engineering","authorizationIds":[],"includedRoleIds":[]}
```

Read it with `GET /api/v1/roles/<id>`. Update with `PUT /api/v1/roles/<id>` and a native JSON body containing the required fields and the latest `version`. `PUT` follows the domain update DTO; it is not a SCIM replace operation. Nested configuration objects and results are JSON values, never JSON strings inside JSON. The browser client only adds the API prefix; it does not discover, translate or choose alternative APIs.

Directory operations support bounded server-side search and pagination. Applications and application entitlements always return `{items,total,offset,limit}`, even when pagination parameters are omitted; their default limits are 24 and 25 respectively, with a maximum of 100. Use the discovered query parameters, such as `GET /api/v1/identities?search=Alex&offset=0&limit=25`, `GET /api/v1/accounts?offset=0`, and `GET /api/v1/applications?offset=0`. Some configuration/summary queries return arrays; directory queries return `{items,total,...}`. Limits and filters are domain-specific. Identity selection filters retain their domain grammar; they are not SCIM filters.

## Errors, concurrency and jobs

HTTP success returns native domain JSON (201 for POST, 200 otherwise). Invalid DTOs, unknown fields/query parameters and invalid identifiers return 400; unauthenticated requests return 401, forbidden operations 403, missing routes/resources 404, and stale versions or relationship conflicts 409. HTTP errors expose `statusCode` and `message`; unexpected server errors are logged with an `X-Request-Id`. Authentication and permissions are checked on the server, including when invoked over MCP. Tenant RLS and original/effective actor attribution remain enforced.

Use the version returned by a read when a write DTO requires it. On conflict, read again and reconcile the intended change. There are no SCIM ETags or If-Match headers. Writes are not automatically retried and do not have a generic idempotency guarantee. If a write response is lost, inspect current state or job history before resubmitting. Background work still uses durable domain jobs; successful submission is not completion. Follow returned job identifiers through the discovered task/history endpoints.

## Implementation

`interfaces/api/domain-operations.registry.ts` registers each handler once. Identity operations use explicit Zod contracts in `contracts/identities.ts`: schemas provide runtime validation, discovery and TypeScript inputs, and `identities.operations.ts` binds them to domain services. Browser callers can use `callOperation` with the same contracts. Other domains currently use Nest route and DTO metadata; migrate those incrementally without registering alternate execution paths. `ManagementApi.execute` dispatches both HTTP and MCP to `DomainInvoker`, which applies the handler's guards and DTO/parameter pipes before calling domain services. Keep domain services independent of transports. Add operations to the registry instead of adding separate agent or UI implementations.

Tests under `test/api` verify discovery, native JSON, HTTP/UI/MCP parity, validation, permissions and removal of old endpoints. Domain integration tests call the public API directly. PostgreSQL tests require separate disposable test database URLs. Historical database migrations remain immutable; the obsolete `scim_operations` table is unused by the new API.

Shared frontend state lives in `shared/composables`: `usePagedQuery` handles stale responses, debouncing, disposal and invalid last-page correction; `useDirectoryRoute` preserves filters and return pages in hash URLs; `useMutation` handles busy/error state and prevents overlapping submissions. Application selectors search and page on the server and hydrate selected records by ID.

Access-request configuration writes live in `AccessRequestConfiguration`, request execution remains in `AccessRequests`, and notification delivery belongs to `AccessEmailWorker`. Application provisioning editor state lives beside the feature in `use-application-provisioning.ts`. Keep domain locks and tenant transactions in these services. Shared test infrastructure is under each workspace's `test/support`.

## OAuth API clients

Administrators manage **OAuth clients** under Administration → Configuration, or
through `GET/POST /api/v1/oauth-clients`, `PUT /api/v1/oauth-clients/:id`, and
`POST /api/v1/oauth-clients/:id/rotate-secret`. Lists support `search` and `offset`
with 50 results per page. Creation and rotation return a secret once. Secrets are
stored as SHA-256 hashes of random 256-bit values and excluded from history.
Disabling a client retains its identity and history; configuration changes and
secret rotation revoke its tokens and pending authorization codes.

Each client gets a workload identity of type `oauth-client`, initially owned by
the creating administrator's identity, and a linked account in the built-in
Identitybox application. Open **Manage identity and access** to manage ownership,
roles, entitlement assignments, tags, lifecycle and access reviews in the regular
identity workflows. Assign the desired Identitybox entitlements and provision
access before using client credentials. Intended assignments alone confer no API
authority. Existing platform permissions, including tenant, object and tag scopes,
are enforced by the same server-side checks. Administrative permissions can be
granted through the same governance process. Clients cannot log in through magic
links, development login or OIDC, and cannot start impersonation.

Exchange client credentials using form-encoded or JSON requests:

```http
POST /auth/oauth/TENANT_UUID/token
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&client_id=CLIENT_UUID&client_secret=SECRET
```

`client_secret_basic` is also supported. Alternatively, use `/auth/oauth/token`
with `X-Tenant-Id`. Successful responses contain `access_token`,
`token_type: "Bearer"` and `expires_in: 3600`. Send the token as
`Authorization: Bearer ...` alongside `X-Tenant-Id` to `/api/v1` or `/mcp`.
These are opaque access tokens, not OIDC ID tokens. There are no refresh tokens or
OAuth scope strings: permissions are provisioned Identitybox entitlements. Every
request checks current account/identity status and effective platform permissions.

Enable **Authorization code grant for humans** and register exact redirect URIs
to allow delegated use. Redirects must use HTTPS, except HTTP loopback development
addresses; credentials and fragments are forbidden. Start a browser flow at:

```text
/auth/oauth/TENANT_UUID/authorize?response_type=code&client_id=CLIENT_UUID&redirect_uri=ENCODED_URI&state=RANDOM_STATE&code_challenge_method=S256&code_challenge=PKCE_CHALLENGE
```

The person logs in and approves the named client on a consent screen. Cancellation
returns `error=access_denied` and the original state to the validated redirect URI.
The client must validate state. Exchange the returned code at the token endpoint
with `grant_type=authorization_code`, `client_id`, `client_secret`, `code`,
`redirect_uri` and `code_verifier`. Codes expire after five minutes, can be used
once, and are bound to the tenant, client, exact redirect URI and S256 PKCE
challenge. Only confidential clients are supported; even authorization code
exchanges require the client secret. Public clients, implicit grants and password
grants are unsupported.

Delegated tokens act as the approving human with that human's current platform
permissions, including scopes and tags. They do not inherit the workload identity's
permissions. OAuth tokens and impersonation sessions cannot approve further
clients or link login providers. Disabling the client or its governed identity/account revokes delegated
access too. History change sets preserve both the effective actor and the OAuth
client ID; client configuration history excludes credential material.

Initialize the fresh-install baseline before starting the API and worker. Set `APP_ORIGIN` to the
browser application's origin in deployments so the authorization endpoint can
send users to login and consent.


### Workflow variable definitions

OpenAPI create/update/test workflow operations and form submission include domain descriptions and complete request-body examples. Each supported template field describes `{{forms.formKey.fieldKey}}`, earlier-form restrictions, missing-answer behavior and expansion limits. Condition examples use typed values instead of interpolation. The simulation operation documents its `forms` input, resolved trace, flat typed `variables` output and side-effect-free scope. The same metadata is returned by MCP discovery; see [workflow API examples](access-workflows.md) and the MCP `configure-access-workflows` guide.
