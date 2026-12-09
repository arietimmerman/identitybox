# Grafana

One organization’s users, teams and direct memberships; excludes cross-organization users and folder permissions.

Integration: [Grafana administrative API documentation](https://grafana.com/docs/grafana/latest/developer-resources/api-reference/http-api/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.
- `organizationId`: Grafana organization ID. Source scope is immutable.

Credential: Administrative API bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Use a Grafana service-account bearer token with organization user/team read and team-membership write permissions (edition-dependent RBAC). Set organizationId; every execution verifies /api/org matches it. This connector uses organization endpoints and does not require the global server-administrator user API. Only team assignment/removal is automated.
