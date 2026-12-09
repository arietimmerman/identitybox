# Attribute transform pipelines

> API: use `/api/v1/...` for the domain paths below. See the [management API](api.md) and discover methods and schemas at `/api/v1/operations`.

Open **Identity configuration → Attributes → an attribute → Sources**. Expand a source and use **Add transformation** to build an ordered pipeline. Only one step is expanded at a time. Reorder or remove steps with the controls in that step.

Built-ins include static values, trim, lowercase, uppercase, literal replace, prefix/suffix, split/join, remove duplicates, filter empty values, text/number/boolean conversion, default values, lookup tables and joining named inputs. Operations validate their input types. Replace is literal, not a regular expression. Lookup keeps unmatched values. A pipeline has at most ten steps.

**Static value** sets fixed text regardless of the incoming value and works without a starting attribute or named inputs. Choose **Add transformation → Static value** and enter the text. Later steps can format it or convert it to a number or boolean. Unlike **Default value**, it also replaces non-empty input. This step is available in identity mappings and provisioning mappings.

**Named inputs** select additional fields from the same application account. Name and source path are explicit; no other account fields are sent to the runner. Join fields combines the named fields in its configured order, skipping null/empty fields. These inputs are independent from the attribute's ordered fallback sources.

**Test with account** evaluates the current draft without saving it or updating identities. The result includes elapsed time and per-step input/output previews. Save sources before using the attribute's **Preview / Apply** workflow. Applying evaluates the saved configuration again; it does not trust an earlier preview.

## Custom JavaScript contract

A JavaScript step contains a function, not a module:

```javascript
function transform(value, inputs) {
  return [inputs.firstName, inputs.lastName]
    .filter(Boolean)
    .join(" ");
}
```

- `value` is the preceding step's output, or the selected source field for the first step.
- `inputs` contains only configured named fields. Missing fields are represented by null.
- Return a synchronous JSON value. Promises, undefined, functions, BigInt, non-finite numbers, unsafe object keys and excessive nesting are rejected.
- Null uses the source's missing-value policy after the pipeline finishes.
- Packages, imports, process access, networking and secrets are not part of the API.
- Code is limited to 32 KiB per step; the entire prepared input and the entire output (including traces) are each limited to 256 KiB.
- The runtime contract is versioned as `identitybox-js-v1`. Saving recalculates each script's SHA-256 hash. Existing database change auditing records configuration versions.

Preview and apply share the same operations implementation. Built-ins run in the API. A mapping containing JavaScript is evaluated in one disposable sandbox, including built-ins and fallback sources, under one total two-second execution budget. Compilation, transformations, microtasks and output serialization are included. Execution errors stop the evaluation; they do not fall through to another source or update an identity. Identity refresh tasks, bulk JavaScript mappings, and JavaScript correlations use a trace-free batch interface: one sandbox handles up to 100 records (further reduced to fit the 256 KiB payload cap), compiling each distinct script once and returning only mapped values. Each batch has a 20-second in-sandbox budget and a 25-second supervisor deadline.

## Isolation and deployment

Custom code is never evaluated in the API or trusted runner service. The runner requires Docker configured with the **gVisor `runsc` runtime**, and checks memory, swap and PID-limit support at startup. It refuses to start without them. There is no ordinary-container or in-process fallback. Sandboxes remain disposable per batch; tenant scripts share a compiled-script cache only within that batch, and the JavaScript context is recreated for each step invocation.

Install gVisor on a **dedicated Linux runner host** using the [official Docker setup](https://gvisor.dev/docs/user_guide/quick_start/docker/). Installing the runtime can require restarting Docker; schedule that separately if the host already runs services.

For local development or the test environment, start the runner from the repository root:

```sh
npm run dev:runner
```

This builds the fixed sandbox image, generates a random token in the ignored `.env` file, configures the API URL, and starts the runner. The runner is capped at 128 MiB, 0.5 CPU and 128 processes; disposable sandboxes retain their stricter per-execution limits below. Docker must have gVisor `runsc` installed and resource limits enabled. The compose file exposes only `127.0.0.1:4010`.

To stop the runner:

```sh
npm run transforms:down
```

For separate hosts, place the runner behind an authenticated private HTTPS endpoint and set that URL in the API. The API rejects remote plain HTTP and redirects. Restrict ingress to the API hosts. The runner also authenticates every request with the shared bearer token. Do not expose Docker's socket or the runner directly to users.

The trusted runner service has Docker socket access and must run on a dedicated host. Neither the API nor a sandbox receives that socket. The sandbox image is resolved to an immutable image ID at runner startup. Use reviewed, digest-pinned base images for production builds and retain the image associated with each runtime release. A semantic runtime change requires a new runtime version and an explicit configuration migration; never silently reinterpret existing scripts.

Each sandbox has:

| Resource | Limit |
| --- | --- |
| Runtime | Mandatory gVisor / runsc |
| Execution | 2 seconds, enforced by an external supervisor |
| Container creation / readiness | 5 seconds each |
| Memory / swap | 128 MiB total, no extra swap |
| CPU | 1 CPU |
| Processes | 32 |
| File descriptors | 64 |
| Filesystem | Read-only; 8 MiB disposable, non-executable /tmp |
| Network | None |
| Privileges | UID/GID 65534, all capabilities dropped, no-new-privileges |
| Mounts / credentials | No host mounts, tokens or database credentials |
| Logs | Docker logging disabled; capped stdout/stderr transport |

The supervisor kills and removes the whole container, not merely the Docker CLI. It also removes containers after success and failure. Maintenance runs one scan at a time, skips locally active sandboxes, and reaps abandoned labeled containers older than 40 seconds (covering batch execution and startup/cleanup deadlines). A cleanup or maintenance failure disables new executions. Once in-flight executions finish, maintenance must successfully remove all leftovers before re-enabling the runner; unsuccessful cleanup keeps execution disabled. Failures and recovery are logged without Docker stderr or source values. Docker CLI processes use two Go scheduler threads to bound overhead; the trusted supervisor permits 128 processes while each disposable sandbox remains limited to 32. Containers and JavaScript contexts are never reused between jobs or tenants. The runtime's `node:vm` context provides API restrictions only; **gVisor is the security boundary**.

The initial runner permits eight executions globally, two per tenant, and thirty per tenant per minute. It has no waiting queue: overload immediately returns HTTP 429. Run one runner service per dedicated Docker host; limits are per runner instance. Horizontal deployments need a shared admission controller if tenant limits must span instances. The API bounds single-record runner calls to 20 seconds and batch calls to 45 seconds, allowing for creation, readiness, execution and cleanup. Identity refresh keeps 50 identities resident, batching each mapping and each dependent JavaScript plan rule separately so later rules see freshly mapped values. Oversized batch inputs and outputs are split into smaller requests; each sandbox still receives at most 100 records and 256 KiB.

## Consistency and auditing

The API reads the mapping, schema, source account and optional target identity, then releases its database transaction before executing. Apply opens a new transaction, locks the records, and verifies their versions before validating and committing the result. Concurrent mapping, schema, account or identity changes produce HTTP 409 with no mapping write.

Structured execution logs contain tenant, actor (API), request ID, script hashes, runtime/image (runner), status and duration. They do not contain source values, script contents, arbitrary console output or user exception text. Configure production log collection/retention for execution auditing; database audit events continue to record configuration and identity changes.

## Verification

`npm test` runs API, built-in, runner protocol, authentication, concurrency, rate-limit and timeout/cleanup tests. Set the documented test database variables to exercise draft preview and concurrent-write integration cases.

After gVisor is installed and the sandbox image built, run the real sandbox checks:

```sh
TEST_GVISOR=1 npm run test -w @identitybox/transform-runner
```

These verify script execution, restricted APIs, infinite-loop termination, invalid/oversized outputs and a clean subsequent invocation. Without `TEST_GVISOR=1`, this live isolation test is explicitly skipped. Mocked supervisor tests are not a substitute for validating the deployed runtime.

API addition: `POST /api/v1/identity-configuration/types/:type/attributes/:id/test` accepts `{ accountId, source }`, where source is an unsaved application source configuration. It is tenant-admin-only and read-only. Source rules now optionally accept `inputs: [{ name, sourcePath }]`; JavaScript steps use `{ op: "javascript", code, runtime: "identitybox-js-v1" }`.

Production hosts can set `TRANSFORM_MAX_CONCURRENT` to an integer from 1 to 8
(default 8) on the runner supervisor. A small single-machine deployment uses 1
to bound concurrent sandbox memory. Invalid values fail startup; per-tenant and
execution isolation limits still apply. See [Scaleway deployment](deployment-scaleway.md).

Customer scripts cannot make outbound requests to external, internal or host
services. The supervisor always launches gVisor with `--network=none`; connector
request/response scripts use this same isolation boundary. Connector network
requests run separately through the public-destination transport described in
[connector architecture](connector-architecture.md#external-network-boundary).
