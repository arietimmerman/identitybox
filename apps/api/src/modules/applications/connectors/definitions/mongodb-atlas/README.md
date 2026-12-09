# MongoDB Atlas

Organization users, teams and explicit organization roles; excludes database users and inherited project privileges.

Integration: [MongoDB Atlas administrative API documentation](https://www.mongodb.com/docs/api/doc/atlas-admin-api-v2/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.
- `organizationId`: Atlas organization ID. Source scope is immutable.

Credential: JSON: clientId and clientSecret (service account). Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Create an Atlas service account with organization member/read access and team-management privileges for writes. Store clientId/clientSecret as JSON; OAuth uses the fixed Atlas token endpoint. Set the 24-character organizationId. The versioned 2025-03-12 API includes active and pending members. Direct organization roles are imported as read-only role:<name> entitlements; only team membership is writable. Database users, credentials and effective project access are excluded.
