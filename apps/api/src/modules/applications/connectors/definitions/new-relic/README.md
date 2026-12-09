# New Relic

Authentication-domain SCIM users, groups and direct memberships; excludes account-role grant evaluation.

Integration: [New Relic administrative API documentation](https://docs.newrelic.com/docs/accounts/accounts/automated-user-management/scim-support-automated-user-management/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: SCIM bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Enable automated user management for the intended authentication domain and generate a SCIM bearer token. Choose the documented US or EU SCIM endpoint. Groups govern access only through separately configured New Relic grants; these grants are not expanded here. User types and licenses remain provider configuration.
