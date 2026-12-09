# SAP SuccessFactors

Use the tenant's OData v2 API base URL (`https://<api-server>/odata/v2`). For OAuth, leave API username empty and store the current OAuth access token as the application credential. Token issuance/renewal (for example SAML-bearer OAuth) remains external; rotate the token through the credential store. Where the tenant still permits Basic authentication, enter `user@company` and store its API password instead. This connector does not implement a SAML assertion issuer.

Grant the integration principal read access to all required User records and fields. The connector reads `User` with the SAP-specific `status in 't','f'` filter so inactive workers remain visible, requests snapshot pagination with a 100-record custom page size (without a total-row `$top` cap), follows every `d.__next` URL within the configured API root, uses `userId` as stable ID and `username` (falling back to userId) as username. It imports the User roster, not the complete Employee Central employment history. External-user status categories are outside this initial roster scope.

[SAP inactive-user contract](https://userapps.support.sap.com/sap/support/knowledge/en/2166571) and [snapshot pagination](https://userapps.support.sap.com/sap/support/knowledge/en/2723468).

Provider documentation: [SAP SuccessFactors](https://help.sap.com/docs/successfactors-platform/sap-successfactors-api-reference-guide-odata-v2).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
