# AWS IAM

IAM users, groups and direct memberships in one AWS account; excludes effective policy evaluation and Identity Center.

Integration: [AWS IAM administrative API documentation](https://docs.aws.amazon.com/IAM/latest/APIReference/).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.
- `accountId`: AWS account ID. Source scope is immutable.

Credential: JSON: accessKeyId, secretAccessKey, optional sessionToken. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Use the official @aws-sdk/client-iam SDK with an explicit JSON credential (accessKeyId, secretAccessKey, optional sessionToken). No host credential chain is used. Set accountId to the 12-digit AWS account ID. Grant iam:ListUsers, iam:ListGroups and iam:GetGroup for inventory, plus iam:AddUserToGroup and iam:RemoveUserFromGroup for writes. ARNs are checked against accountId before emitting inventory or writing. External IDs are stable UserId/GroupId values; names are resolved before writes. SDK retries are disabled; all signed requests pass through the existing bounded HTTP boundary. IAM users have unknown status because a user may have multiple independent credentials. This connector does not create, disable or issue credentials.
