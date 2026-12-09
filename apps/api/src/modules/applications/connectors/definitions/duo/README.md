# Cisco Duo

Duo users, groups and direct memberships; excludes devices and authentication factors.

Integration: [Cisco Duo administrative API documentation](https://duo.com/docs/adminapi).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: JSON: integrationKey and secretKey. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

The endpoint ends at `/admin`; paged inventory uses v2 and lifecycle writes use v1. Requests use the documented HMAC-SHA1 signing protocol, with no passwords or factors exported.

## Provider setup and semantics

Set the base URL to https://api-XXXXXXXX.duosecurity.com/admin. Use JSON integrationKey and secretKey from an Admin API application with resource read/write permissions. Paged inventory uses v2 users/groups/group-users endpoints; lifecycle and direct membership writes use v1. Requests use the documented HMAC-SHA1 canonical signing protocol. Enable sets status=active; disable sets status=disabled. Neither changes authentication factors. Directory-synchronized resources can reject writes and should be governed at their source.
