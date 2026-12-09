# Atlassian Cloud

An organization administrator creates a user provisioning directory in Atlassian Administration (requires the relevant Atlassian Guard plan). Copy its Directory ID and directory API key into the application. The connector derives `https://api.atlassian.com/scim/directory/<directoryId>`; do not use a Jira site API token.

The connector imports/provisions SCIM directory users and groups and their direct memberships. It supports account create/update/enable/disable/delete and group assignment/removal using inherited SCIM v2 requests. Directory scope is not a complete Jira/Confluence entitlement or permission inventory. Existing manually managed site accounts may not be visible to this provisioning directory. Subsequent aggregation supplies observed membership evidence; a successful write alone does not.

Provider documentation: [Atlassian Cloud](https://developer.atlassian.com/cloud/admin/user-provisioning/rest/intro/).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
