# Keeper

Node-scoped SCIM users and teams; excludes vault contents and enterprise-wide role evaluation.

Integration: [Keeper administrative API documentation](https://docs.keeper.io/en/enterprise-guide/user-and-team-provisioning/azure-ad-provisioning-scim).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: SCIM bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Enable SCIM provisioning for a Keeper enterprise node and reserve the relevant email domain. Copy the node-specific endpoint and token. It reads users and teams only in that node. SCIM deactivation locks the managed user; provisioning may queue users/teams for approval. It does not create vault contents or prove vault activation.
