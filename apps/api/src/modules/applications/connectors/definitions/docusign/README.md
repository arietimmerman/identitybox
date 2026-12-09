# DocuSign

SCIM-managed users and permission groups in the configured DocuSign scope.

Integration: [DocuSign administrative API documentation](https://support.docusign.com/s/document-item?bundleId=rrf1583359212854&topicId=xuw1746566890048.html).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: SCIM bearer token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, create, update, enable, disable, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Enable SCIM for the intended DocuSign account in Organization settings and copy its generated Base URL and SCIM bearer token. Use the vendor-generated SCIM URL; the example is not an account discovery mechanism. Do not append the Entra-specific aadOptscim062020 query flag. Account visibility, supported groups and active-state behavior depend on the enabled DocuSign integration. Validate these in that account before automation.
