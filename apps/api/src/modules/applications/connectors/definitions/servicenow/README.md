# ServiceNow

Users, groups and direct group memberships through the Table API. Requires table and field ACL access; roles and ticket workflows are outside this connector.

## Setup and scope

Use the instance URL ending in `.service-now.com`. Authorize an OAuth principal with read access to sys_user, sys_user_group and sys_user_grmember and all requested fields; grant create/update access only for operations you enable. Create requires user_name. Enable/disable changes active. Group changes create/delete sys_user_grmember records. Table API X-Total-Count is required: short pages can result from ACL filtering, so offset advances by the requested limit. Domain separation and ACL visibility still constrain inventory. Do not treat a restricted roster as the entire organization.

Create an application using **ServiceNow** and enter the connection fields in the shared editor. Store the oauth access token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "baseUrl": "https://example.service-now.com"
  }
}
```

Run connection testing and schema preview, then an aggregation through Tasks. Review account status and membership coverage before enabling provisioning or missing-account policies. Source endpoints and scope settings are immutable; create a separate application to change the source. Tokens are supplied by the credential store per execution; this adapter does not perform OAuth authorization or refresh-token exchanges.

## Supported operations

aggregate, create, update, enable, disable, assign, unassign. The runtime rejects all other actions and nonstandard account/entitlement types before writing. Account fields use native provider names, with escaped nested mapping paths where applicable. Group creation and deletion are not account lifecycle operations.

Inventory is paged through the existing bounded batch pipeline. HTTP failures, malformed collections, invalid continuation links and provider error envelopes abort the run; tenant orchestration decides whether inventory is committed. Successful writes do not prove observed access. Use membership read-back or a later aggregation.

## Implementation and verification

The browser-safe manifest, validated registration and implementation are local to this directory. The common catalog and trusted registry are the only assembly points; the adapter does not import persistence, jobs, HTTP controllers or UI code. Shared transport retains destination confinement, credential separation, redirect rejection and before-send write markers. No tenant configuration can load executable modules.

Contract tests: `apps/api/test/applications/enterprise-connectors.test.ts`. They use injected transports and synthetic data; they do not certify live provider compatibility, licensing, permissions or production deployment. Apply the enterprise-connectors database migration before using this type. Confirm the documented setup in a provider sandbox before enabling real provisioning.

Provider reference: [ServiceNow API documentation](https://www.servicenow.com/docs/r/xanadu/api-reference/rest-apis/c_TableAPI.html).
