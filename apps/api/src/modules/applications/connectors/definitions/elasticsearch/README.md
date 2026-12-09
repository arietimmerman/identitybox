# Elasticsearch

Native-realm users, roles and direct role assignments; excludes external-realm users and effective privileges.

Integration: [Elasticsearch administrative API documentation](https://www.elastic.co/docs/api/elasticsearch/group/endpoint-security).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: Administrative API bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Supply an encoded Elasticsearch API key with read_security/manage_security privileges appropriate to enabled operations. Use a public HTTPS cluster endpoint with its normal certificate validation. Users come from the native security realm; external-realm users are absent. Account creation is unavailable because Elasticsearch requires a password or password hash and this connector does not issue credentials. Update changes profile fields; enable/disable uses dedicated security endpoints. Role membership changes read the complete existing role list first; avoid concurrent role controllers.
