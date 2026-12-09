# OneLogin

Users, roles and directly assigned role memberships; excludes calculated effective application access.

Integration: [OneLogin administrative API documentation](https://developers.onelogin.com/api-docs/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: JSON: clientId and clientSecret. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Create an API credential with Manage Users or Manage All permissions. Store JSON clientId/clientSecret. The adapter acquires a token at the configured OneLogin origin and reads v2 users/roles with Link pagination. Creation requires username and email. Enable sets status=1 and disable sets status=2 (suspended). Role membership writes use the v2 role-users API; mappings may separately affect access and must be reviewed.
