# monday.com

Enterprise SCIM users, teams and direct memberships; excludes board permissions.

Integration: [monday.com administrative API documentation](https://support.monday.com/hc/en-us/articles/360021893619-SCIM-Provisioning-API).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: SCIM bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Requires monday.com Enterprise. Generate a SCIM bearer token under Administration > Security > SCIM and use https://<account>.monday.com/scim/v2. Groups map to teams. Deactivation and team membership may affect paid seats; board-level permissions are excluded.
