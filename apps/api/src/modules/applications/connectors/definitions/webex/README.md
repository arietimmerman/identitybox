# Cisco Webex

Organization people and directly assigned licenses. Licenses are read-only entitlements; messaging teams and groups are outside this connector.

## Setup and scope

Set the immutable organization ID and supply an organization administrator OAuth/service-app access token. Inventory requires spark-admin:people_read and spark-admin:licenses_read; writes require spark-admin:people_write. Create requires emails (map emails/0 for the primary address). People are checked against the configured organization. Licenses are read-only entitlements represented under the standard group type; subsequent aggregation supplies license evidence. Enable/disable changes loginEnabled. Update retains existing writable people fields, including roles and licenses, because Webex uses PUT. Teams, rooms, group membership writes, license assignment, deletion and automatic token refresh are outside this adapter.

Create an application using **Cisco Webex** and enter the connection fields in the shared editor. Store the organization administrator oauth access token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "organizationId": "<organization ID>"
  }
}
```

Run connection testing and schema preview, then an aggregation through Tasks. Review account status and membership coverage before enabling provisioning or missing-account policies. Source endpoints and scope settings are immutable; create a separate application to change the source. Tokens are supplied by the credential store per execution; this adapter does not perform OAuth authorization or refresh-token exchanges.

## Supported operations

aggregate, create, update, enable, disable. The runtime rejects all other actions and nonstandard account/entitlement types before writing. Account fields use native provider names, with escaped nested mapping paths where applicable. Group creation and deletion are not account lifecycle operations.

Inventory is paged through the existing bounded batch pipeline. HTTP failures, malformed collections, invalid continuation links and provider error envelopes abort the run; tenant orchestration decides whether inventory is committed. Successful writes do not prove observed access. Use a later aggregation for license evidence.

## Implementation and verification

The browser-safe manifest, validated registration and implementation are local to this directory. The common catalog and trusted registry are the only assembly points; the adapter does not import persistence, jobs, HTTP controllers or UI code. Shared transport retains destination confinement, credential separation, redirect rejection and before-send write markers. No tenant configuration can load executable modules.

Contract tests: `apps/api/test/applications/enterprise-connectors.test.ts`. They use injected transports and synthetic data; they do not certify live provider compatibility, licensing, permissions or production deployment. Apply the enterprise-connectors database migration before using this type. Confirm the documented setup in a provider sandbox before enabling real provisioning.

Provider reference: [Cisco Webex API documentation](https://developer.webex.com/docs/api/v1/people).
