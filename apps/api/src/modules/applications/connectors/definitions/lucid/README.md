# Lucid

Enterprise SCIM users and groups or teams selected by the token’s integration; excludes document shares.

Integration: [Lucid administrative API documentation](https://developer.lucid.co/reference/overview-scim).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: SCIM bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Requires Lucid Enterprise and a SCIM token for either admin management (organizational groups) or content access (teams). Use a separate Identitybox application per integration. SCIM licensing can require auto-purchase licenses. Group membership does not represent every document share.
