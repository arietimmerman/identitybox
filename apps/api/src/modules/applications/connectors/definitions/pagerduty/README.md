# PagerDuty

Users, teams and direct memberships; excludes schedules and escalation policies.

Integration: [PagerDuty administrative API documentation](https://docs.pagerduty.com/developer/api-concepts).

## Configuration

- `baseUrl`: API endpoint. Source scope is immutable.

Credential: PagerDuty REST API token. Store it in the existing encrypted credential store or an approved vault alias, never in settings. Required provider plan, API permissions and complete scope visibility must be verified by the administrator.

## Operations and limits

Advertised operations: aggregate, assign, unassign. Permanent deletion, credential issuance and entitlement creation are not exposed. Invitations and provider writes are not observed access evidence; aggregate or read back afterward. Direct memberships do not imply inherited effective access. Membership assignment may consume a paid seat.

Pagination and malformed responses fail before inventory persistence. HTTP errors, including rate limits, fail explicitly for durable job handling; these adapters do not blindly retry writes. Shared transport, response and aggregation limits apply. Schema sampling reads only a bounded sample.

Synthetic contract tests are implementation evidence, not live provider certification. No production provider connection or deployment is implied.

## Provider setup and semantics

Use a REST API token with permission to list all governed users, teams and team members, plus team membership writes if enabled. Account creation, notification rules and escalation policies are excluded. Explicit team membership writes use team/users endpoints. US and EU API endpoints are supported.
