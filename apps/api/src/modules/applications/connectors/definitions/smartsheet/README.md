# Smartsheet

Organization users, visible groups and direct memberships. Deletion and suspension are deliberately unavailable; verify group visibility with the token owner.

## Setup and scope

Use the regional API root https://api.smartsheet.com/2.0 (or .eu/.au) with a System Administrator token and group visibility. The API only returns groups visible to the principal: verify coverage with a sample of known groups. Create requires email, with admin and licensedSheetCreator defaulting to false. Group assignment resolves the existing user email; membership removal uses the user ID. Disable and delete are deliberately unavailable because licensing, ownership transfer and destructive removal require a separate process. The API can change seats and permissions; review mapped admin/license fields.

Create an application using **Smartsheet** and enter the connection fields in the shared editor. Store the system administrator api token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "baseUrl": "https://api.smartsheet.com/2.0"
  }
}
```

Run connection testing and schema preview, then an aggregation through Tasks. Review account status and membership coverage before enabling provisioning or missing-account policies. Source endpoints and scope settings are immutable; create a separate application to change the source. Tokens are supplied by the credential store per execution; this adapter does not perform OAuth authorization or refresh-token exchanges.

## Supported operations

aggregate, create, update, assign, unassign. The runtime rejects all other actions and nonstandard account/entitlement types before writing. Account fields use native provider names, with escaped nested mapping paths where applicable. Group creation and deletion are not account lifecycle operations.

Inventory is paged through the existing bounded batch pipeline. HTTP failures, malformed collections, invalid continuation links and provider error envelopes abort the run; tenant orchestration decides whether inventory is committed. Successful writes do not prove observed access. Use membership read-back or a later aggregation.

## Implementation and verification

The browser-safe manifest, validated registration and implementation are local to this directory. The common catalog and trusted registry are the only assembly points; the adapter does not import persistence, jobs, HTTP controllers or UI code. Shared transport retains destination confinement, credential separation, redirect rejection and before-send write markers. No tenant configuration can load executable modules.

Contract tests: `apps/api/test/applications/enterprise-connectors.test.ts`. They use injected transports and synthetic data; they do not certify live provider compatibility, licensing, permissions or production deployment. Apply the enterprise-connectors database migration before using this type. Confirm the documented setup in a provider sandbox before enabling real provisioning.

Provider reference: [Smartsheet API documentation](https://developers.smartsheet.com/api/smartsheet/openapi/users/list-users).
