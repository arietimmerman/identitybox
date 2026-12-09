# Web services

Configure a public HTTPS base URL and authentication, then use the shared operation editor for collection reads and account/entitlement writes. SCIM and Entra protocol presets remain available. Custom request/response JavaScript continues to run only in the isolated transform runtime.

The existing JSON shape, per-type overrides, named vault-backed connections, pagination response contract, destination confinement, credential boundaries and before-send marker are unchanged. An operation without a protocol default or enabled explicit request is unsupported.

`connector.ts` owns the shared HTTP execution adapter; `operations.ts` implements operation execution and snapshot validation. `manifest.ts` and `registration.ts` expose the common connector definition and factory. Transport, connection wire schemas and tenant orchestration remain shared infrastructure outside this directory.
