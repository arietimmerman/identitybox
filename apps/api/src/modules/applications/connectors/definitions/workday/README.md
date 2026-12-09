# Workday

Create an advanced custom worker report, enable it as a web service, and grant a dedicated integration user permission to run it. Copy its JSON report URL. Enter the directory portion as Base URL and its final URL segment as Report name. The connector adds `format=json`.

Include every governed worker, including terminated/inactive workers, with stable scalar ID, username and status columns. Defaults are `Employee_ID`, `User_Name`, and `Active` (`1` means active); configure the aliases to match the report. Nested report attributes are retained. Missing status is unknown. The integration password is the application credential. A report may need Workday administrator assistance; this does not use SOAP or require customer JavaScript.

This adapter consumes a complete RaaS JSON report, not a delta report. Reports exceeding the HTTP response limit fail before persistence. Split source applications by stable non-overlapping report scopes when necessary. Changing the report, its directory or ID field requires a new application.

Provider documentation: [Workday](https://developer.workday.com/documentation/hto1529968349582/ConceptReportsasaServiceRaaS).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
