# Dropbox Business

Team members, groups and direct memberships. Suspend and unsuspend existing members; invitations, removal and content transfer are not automated.

## Setup and scope

Authorize a Dropbox Business team app with team member and group read scopes (members.read and groups.read) and members.write for suspend/unsuspend. Use a team OAuth access token. Member inventory includes removed records, with active/suspended/removed preserved in source attributes; invited/unknown states are not claimed active. Group members are read through their own cursor-paged endpoint. Suspend uses wipe_data=false. Invitations, updates, removal, file transfers and membership writes are not implemented. Removed users cannot necessarily be unsuspended; provider errors are retained as failed operations.

Create an application using **Dropbox Business** and enter the connection fields in the shared editor. Store the team oauth access token in the encrypted application credential or an approved external credential reference, never in settings. Example configuration (replace example values):

```json
{
  "version": 1,
  "settings": {}
}
```

Run connection testing and schema preview, then an aggregation through Tasks. Review account status and membership coverage before enabling provisioning or missing-account policies. Source endpoints and scope settings are immutable; create a separate application to change the source. Tokens are supplied by the credential store per execution; this adapter does not perform OAuth authorization or refresh-token exchanges.

## Supported operations

aggregate, enable, disable. The runtime rejects all other actions and nonstandard account/entitlement types before writing. Account fields use native provider names, with escaped nested mapping paths where applicable. Group creation and deletion are not account lifecycle operations.

Inventory is paged through the existing bounded batch pipeline. HTTP failures, malformed collections, invalid continuation links and provider error envelopes abort the run; tenant orchestration decides whether inventory is committed. Successful writes do not prove observed access. Use membership read-back or a later aggregation.

## Implementation and verification

The browser-safe manifest, validated registration and implementation are local to this directory. The common catalog and trusted registry are the only assembly points; the adapter does not import persistence, jobs, HTTP controllers or UI code. Shared transport retains destination confinement, credential separation, redirect rejection and before-send write markers. No tenant configuration can load executable modules.

Contract tests: `apps/api/test/applications/enterprise-connectors.test.ts`. They use injected transports and synthetic data; they do not certify live provider compatibility, licensing, permissions or production deployment. Apply the enterprise-connectors database migration before using this type. Confirm the documented setup in a provider sandbox before enabling real provisioning.

Provider reference: [Dropbox Business API documentation](https://www.dropbox.com/developers/documentation/http/teams).
