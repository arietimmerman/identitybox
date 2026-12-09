# PingOne

Environment users, groups and direct memberships; excludes dynamic membership writes.

Integration: [PingOne administrative API documentation](https://developer.pingidentity.com/pingone-api/platform/users/users-1/read-all-users.html).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: Environment API access token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Supply a current worker-application access token for the selected environment with identity-directory read and enabled write privileges. Token renewal uses the existing credential mechanism, not this adapter. Creation requires username and population/id. Only DIRECT membership is observed; dynamic/inherited memberships are excluded. Dynamic or external groups reject direct writes. Profile PATCH and enabled-state PUT remain separate.
