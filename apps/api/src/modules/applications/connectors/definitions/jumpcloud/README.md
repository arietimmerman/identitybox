# JumpCloud

Directory users, user groups and direct memberships; excludes device associations.

Integration: [JumpCloud administrative API documentation](https://docs.jumpcloud.com/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: JumpCloud API key. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Supply a JumpCloud administrator API key with read access to systemusers and v2 usergroups, plus write privileges for enabled operations. Version 1 user records and version 2 user-group records are normalized together. User-group membership operations use the documented op/type/id patch form. Dynamic groups reject manual membership writes. Creation does not set a password; configure the provider onboarding policy separately.
