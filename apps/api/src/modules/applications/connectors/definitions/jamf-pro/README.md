# Jamf Pro

Jamf Pro administrator accounts and groups; excludes managed-device end users and device inventory.

Integration: [Jamf Pro administrative API documentation](https://developer.jamf.com/jamf-pro/docs/classic-api-minimum-required-privileges-and-endpoint-mapping).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: JSON: clientId and clientSecret (API client). Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Use a Jamf Pro API client with Read User Accounts and Groups, and Update User Accounts and Groups for membership writes. Store clientId/clientSecret as JSON. OAuth tokens are acquired per execution. Classic API JSON reads enumerate administrator accounts/groups; XML writes replace the user account group list after reading it. Preserve all unrelated memberships and avoid concurrent writers. Password values from account responses are discarded. This is not device or device-owner aggregation.
