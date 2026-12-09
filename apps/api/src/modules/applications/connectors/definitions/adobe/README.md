# Adobe

Organization users, user groups and product profiles; excludes technical accounts.

Integration: [Adobe administrative API documentation](https://adobe-apiplatform.github.io/umapi-documentation/en/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.
- `organizationId`: Adobe organization ID. Source scope is immutable.
- `clientId`: Adobe API client ID. Source scope is immutable.

Credential: Adobe IMS access token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Enable UMAPI for an Adobe enterprise organization. Set organizationId to the AdobeOrg ID and clientId to the integration API key. Supply a current IMS OAuth server-to-server access token. This adapter does not refresh Adobe tokens. It governs existing user-group and product-profile membership; account creation and termination are outside its scope.
