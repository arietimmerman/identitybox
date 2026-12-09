# Freshservice

Agents, agent groups and direct memberships. Requesters, lifecycle suspension, deletion and group writes are outside this connector.

## Setup and scope

Use your `.freshservice.com` instance and an administrator API key; the adapter sends Basic authentication with the key as username and X as password. Set the group workspace ID explicitly (default 1). Agents are account-scoped; groups are scoped to that workspace. Current group members come from members, not the retired agent_ids field. Observers, leaders and pending approvals are not treated as ordinary membership. Create requires email and first_name; configure additional provider-required attributes through supported mappings. This version targets ordinary Freshservice, not MSP-specific client onboarding. Requesters, group writes, suspension and deletion are outside this adapter.

Create an application using **Freshservice** and enter the connection fields in the shared editor. Store the administrator api key in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {
    "baseUrl": "https://example.freshservice.com",
    "workspaceId": "1"
  }
}
```

Run connection testing and schema preview, then an aggregation through Tasks. Review account status and membership coverage before enabling provisioning or missing-account policies. Source endpoints and scope settings are immutable; create a separate application to change the source. Tokens are supplied by the credential store per execution; this adapter does not perform OAuth authorization or refresh-token exchanges.

## Supported operations

aggregate, create, update. The runtime rejects all other actions and nonstandard account/entitlement types before writing. Account fields use native provider names, with escaped nested mapping paths where applicable. Group creation and deletion are not account lifecycle operations.

Inventory is paged through the existing bounded batch pipeline. HTTP failures, malformed collections, invalid continuation links and provider error envelopes abort the run; tenant orchestration decides whether inventory is committed. Successful writes do not prove observed access. Use membership read-back or a later aggregation.

## Implementation and verification

The browser-safe manifest, validated registration and implementation are local to this directory. The common catalog and trusted registry are the only assembly points; the adapter does not import persistence, jobs, HTTP controllers or UI code. Shared transport retains destination confinement, credential separation, redirect rejection and before-send write markers. No tenant configuration can load executable modules.

Contract tests: `apps/api/test/applications/enterprise-connectors.test.ts`. They use injected transports and synthetic data; they do not certify live provider compatibility, licensing, permissions or production deployment. Apply the enterprise-connectors database migration before using this type. Confirm the documented setup in a provider sandbox before enabling real provisioning.

Provider reference: [Freshservice API documentation](https://api.freshservice.com/).
