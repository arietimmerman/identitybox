# Delimited file (CSV)

Import a UTF-8 delimited file with a header row. Configure delimiter, stable ID and username columns. Optional status and membership columns, quoting and multiline fields retain their existing behavior. Files remain the aggregation input.

CSV alone is import-only. Configure its optional web-services write-back to support account lifecycle and membership operations; the connector delegates capability checks, lookup and membership verification to that connection. Credentials use the application credential store. Preserve source IDs when modifying column mappings.

`configuration.ts` owns the existing CSV configuration shape and validator; `inventory.ts` parses and normalizes the file; `connector.ts` owns the runtime adapter. `manifest.ts` provides browser-safe metadata and `registration.ts` binds validation and construction to the common connector registry.
