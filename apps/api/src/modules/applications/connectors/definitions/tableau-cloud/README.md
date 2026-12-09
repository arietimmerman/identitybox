# Tableau Cloud

Site SCIM users, groups and direct memberships. Disable removes the user license; it is not a global identity suspension.

## Setup and scope

Enable SCIM for the Tableau Cloud site and copy the generated base URL and SCIM token from its authentication settings. This adapter accepts the standard https://scim.online.tableau.com/pods/<pod>/sites/<site>/scim/v2 endpoint; custom domains require a separately reviewed adapter. Create requires userName (email), optionally siteRoles. Update accepts siteRoles and active; unsupported profile fields are rejected because Tableau ignores them. Disable makes the user unlicensed; enable restores licensed status subject to site rules/capacity. Delete removes the site user subject to content ownership restrictions. Group removal uses members with a value array. Organization-wide suspension and content transfer are outside this adapter.

Create an application using **Tableau Cloud** and enter the connection fields in the shared editor. Store the scim bearer token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "baseUrl": "https://scim.online.tableau.com/pods/example/sites/example/scim/v2"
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

Provider reference: [Tableau Cloud API documentation](https://help.tableau.com/current/api/scim-api/en-us/index.html).
