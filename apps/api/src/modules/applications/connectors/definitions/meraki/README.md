# Cisco Meraki

Organization administrators and explicit organization/network access; excludes network clients.

Integration: [Cisco Meraki administrative API documentation](https://developer.cisco.com/meraki/api-v1/get-organization-admins/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.
- `organizationId`: Meraki organization ID. Source scope is immutable.

Credential: Administrative API bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Use a Dashboard API key with access to the configured organizationId. This adapter reads administrator accounts and represents explicit organization/network access as read-only entitlement records. Create invites an administrator; update changes administrator fields. Assign/unassign, suspension and deletion are unavailable. SAML administrator roles and network clients are excluded.
