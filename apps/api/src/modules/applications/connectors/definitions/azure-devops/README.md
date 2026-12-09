# Azure DevOps

Enter the Azure DevOps organization name and a personal access token with Graph read (`vso.graph`) permission. Save the PAT through the credential control; configure its expiration and rotation in Azure DevOps. No app registration is needed for this PAT-based adapter.

The connector reads organization Graph users and groups from `vssps.dev.azure.com`, follows `X-MS-ContinuationToken`, and queries each user's direct memberships with `direction=up&depth=1`. Graph descriptors are the stable IDs. Memberships outside the returned group collection and nested group expansion are excluded. Graph users do not establish login enabled state, so status remains unknown. Project permissions, repository ACLs, licenses and effective access are not imported. This initial adapter is inventory-only.

[Direct memberships contract](https://learn.microsoft.com/en-us/rest/api/azure/devops/graph/memberships/list?view=azure-devops-rest-7.1).

Provider documentation: [Azure DevOps](https://learn.microsoft.com/en-us/rest/api/azure/devops/graph/users/list?view=azure-devops-rest-7.1).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
