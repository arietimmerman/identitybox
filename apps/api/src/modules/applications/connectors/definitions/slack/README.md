# Slack

Use a Slack Business+ or Enterprise workspace/organization and an admin OAuth token authorized for SCIM (`admin` scope). Keep the token owner in the required admin/owner role. Save the token through the application credential control. The endpoint is fixed to `https://api.slack.com/scim/v2`.

The connector imports SCIM users, groups and direct memberships and supports create/update/enable/disable/delete and group assignment/removal through SCIM v2. Slack DELETE deactivates a user; it does not permanently erase the person. Group membership is not channel access, and channels, message history and fine-grained workspace roles are not imported. Slack's documented token-owner and target-user permission restrictions still apply.

Provider documentation: [Slack](https://docs.slack.dev/reference/scim-api/).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
