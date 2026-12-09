# Snowflake

SCIM-owned users, roles and direct user-role grants. Does not expand inherited roles or govern SQL object privileges.

## Setup and scope

Configure a SCIM security integration and its provisioning role, generate a SCIM bearer token, and provide the account endpoint https://<account>.snowflakecomputing.com/scim/v2. The SCIM provisioning role must own the users/roles it manages. Create requires userName and any account-policy-required attributes. Roles appear as group entitlements; memberships are direct user-role grants, not inherited SQL privileges. Snowflake reports a moving lower-bound total while paging; the connector follows it to completion. Enable/disable sets active. Delete performs SCIM user deletion; review this separately from suspension. Rotate the integration token before expiry.

Create an application using **Snowflake** and enter the connection fields in the shared editor. Store the scim integration bearer token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "baseUrl": "https://example.snowflakecomputing.com/scim/v2"
  }
}
```

Run connection testing and schema preview, then an aggregation through Tasks. Review account status and membership coverage before enabling provisioning or missing-account policies. Source endpoints and scope settings are immutable; create a separate application to change the source. Tokens are supplied by the credential store per execution; this adapter does not perform OAuth authorization or refresh-token exchanges.

## Supported operations

aggregate, create, update, enable, disable, delete, assign, unassign. The runtime rejects all other actions and nonstandard account/entitlement types before writing. Account fields use native provider names, with escaped nested mapping paths where applicable. Group creation and deletion are not account lifecycle operations.

Inventory is paged through the existing bounded batch pipeline. HTTP failures, malformed collections, invalid continuation links and provider error envelopes abort the run; tenant orchestration decides whether inventory is committed. Successful writes do not prove observed access. Use membership read-back or a later aggregation.

## Implementation and verification

The browser-safe manifest, validated registration and implementation are local to this directory. The common catalog and trusted registry are the only assembly points; the adapter does not import persistence, jobs, HTTP controllers or UI code. Shared transport retains destination confinement, credential separation, redirect rejection and before-send write markers. No tenant configuration can load executable modules.

Contract tests: `apps/api/test/applications/enterprise-connectors.test.ts`. They use injected transports and synthetic data; they do not certify live provider compatibility, licensing, permissions or production deployment. Apply the enterprise-connectors database migration before using this type. Confirm the documented setup in a provider sandbox before enabling real provisioning.

Provider reference: [Snowflake API documentation](https://docs.snowflake.com/en/user-guide/scim-api-references).
