# Databricks

Account SCIM users, groups and direct memberships; excludes service principals and inherited workspace access.

Integration: [Databricks administrative API documentation](https://docs.databricks.com/api/account/accountusers).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: SCIM bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Copy the account SCIM endpoint for your cloud and account ID, using /api/2.0/accounts/<account>/scim/v2 or /api/2.1/accounts/<account>/scim/v2. Supply an account-admin bearer token authorized for SCIM. This is account-level provisioning, not a workspace-local user directory. Service principals and inherited workspace assignments are excluded.
