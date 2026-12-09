# Bitwarden

Organization members, groups and direct memberships; excludes vault contents and collection permissions.

Integration: [Bitwarden administrative API documentation](https://bitwarden.com/help/public-api/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: JSON: clientId and clientSecret (Organization API key). Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Use an Organization Public API key from the organization owner. Store JSON clientId (organization-prefixed ID) and clientSecret. The adapter exchanges it for an api.organization token at the matching US/EU identity endpoint per execution. It reads /members, /groups and group /member-ids, and replaces member IDs only after reading the complete existing list. Concurrent membership administration by another controller must be avoided.
