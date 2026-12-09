# Splunk Enterprise

Local authentication users, roles and direct assignments; excludes external-directory users and effective capability expansion.

Integration: [Splunk Enterprise administrative API documentation](https://help.splunk.com/en/splunk-enterprise/rest-api-reference/9.1/access-endpoints/access-endpoint-descriptions).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: Splunk authentication token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Supply a Splunk session authentication token with list_all_users and read-role permissions, plus edit_user for membership changes. Use the public HTTPS management endpoint; no TLS verification bypass is supported. Only content.type=Splunk users are governed. Roles are read-modify-written with repeated form parameters, preserving unrelated roles. Removing the last role is rejected. Password values and hashes are never inventory attributes.
