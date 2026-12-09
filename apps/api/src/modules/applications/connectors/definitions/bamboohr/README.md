# BambooHR

Generate an API key for a dedicated BambooHR user whose permissions cover all governed employees and required fields. Enter only the company subdomain, then save the key through the application credential control. The key is sent as the HTTP Basic username with password `x`; it never enters connector configuration.

This uses the cursor-paginated `/api/v1/employees` roster, not the published company directory (which excludes inactive employees). It requests work email and status, retains returned attributes, uses `employeeId` as stable ID and work email as username (falling back to employeeId). Status is active/disabled only when BambooHR returns it; restricted/missing status remains unknown. Follow `_links.next` until exhausted. Confirm service-user roster visibility before enabling an authoritative source or missing-account actions.

Provider documentation: [BambooHR](https://documentation.bamboohr.com/reference/list-employees).

`manifest.ts` is browser-safe setup and capability metadata. `connector.ts` owns provider behavior. `registration.ts` supplies its validator and factory to the trusted connector registry. Tenant configuration cannot load executable modules.
