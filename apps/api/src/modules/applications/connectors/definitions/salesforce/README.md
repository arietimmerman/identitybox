# Salesforce

Users, public groups and direct user memberships. Deactivation retains the Salesforce user; profiles and permission sets are outside this connector.

## Setup and scope

Use a Salesforce instance URL ending in `.my.salesforce.com` and an API version enabled in that org (default v62.0). The OAuth principal needs API access, visibility of User/Group/GroupMember and permission to manage users and public groups. Create mappings require Username, Email, LastName, Alias, TimeZoneSidKey, LocaleSidKey, EmailEncodingKey, LanguageLocaleKey and ProfileId. This connector reads only Regular/public groups and direct user members; it does not expand nested groups or import permission sets. Salesforce does not support deleting User records. Enable/disable changes IsActive.

Create an application using **Salesforce** and enter the connection fields in the shared editor. Store the oauth access token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "baseUrl": "https://example.my.salesforce.com",
    "apiVersion": "v62.0"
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

Provider reference: [Salesforce API documentation](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-query.html).
