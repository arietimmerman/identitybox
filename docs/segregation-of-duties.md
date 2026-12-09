# Segregation of duties

Administrators configure policies under **Access governance → Segregation of duties**. Give a policy a recognizable name and add roles or application entitlements to two groups using the searchable, paginated picker. Holding **any** item from each group is a violation. Each group supports up to 100 items. Policies can be deactivated without losing their audit history.

For example, Group A can contain supplier creation entitlements in several applications and Group B can contain payment approval entitlements. A person with one entitlement from each group violates the policy. Nested roles are expanded, so requesting a parent role cannot bypass entitlement conflicts.

## Request enforcement

Grant requests check their entire cart before creating any request records. Checks include:

- Currently valid, active direct role and authorization assignments, with recursive role inclusions and role entitlements.
- Observed entitlements on accounts linked to the identity, including disabled or locked accounts; deleted accounts are excluded. Disabling an account does not establish that its entitlements were removed.
- Pending grant requests, including the access they would confer through nested roles.
- All newly requested access for the subject.

Evidence retains intended, observed, pending and proposed sources separately. A conflict involving proposed access blocks the whole submission and names the policy. Existing conflicts unrelated to the proposed access remain visible in evaluations without blocking unrelated requests. Removal requests remain available for remediation.

The final approval checks again immediately before writing assignments and queuing provisioning. A conflict leaves the approval pending, allowing a reviewer to reject it or retry after remediation. Submissions and final approvals serialize on each subject's database row; simultaneous requests cannot independently reserve conflicting access. Multi-subject submissions lock subjects in stable order.

These checks enforce the access-request path. Manual assignments, rule-based role assignments, external application changes and role definition edits can create violations; scheduled evaluations detect them. Policies do not automatically revoke access or override connector outcomes.

## Evaluation and performance

Use **Tasks → Evaluate segregation of duties** to run an evaluation or configure its recurring schedule. The PostgreSQL-backed worker evaluates up to 200 identities per transaction using keyset traversal. Each committed batch persists its cursor, progress, violation count and evidence. A crash rolls back the batch, and another worker can resume it. Concurrent workers skip locked scans. Failed batches record a generic error and retry after a minute; details stay in worker logs.

Findings show the latest scan, with 50 results per page. They are historical evidence, evaluated against access and policy configuration as each batch ran, rather than a tenant-wide point-in-time snapshot. Run another evaluation after remediation or policy changes. Pending requests participate only in request enforcement; background findings describe intended and observed access.

The evaluator uses one tenant-scoped SQL query per subject batch; request checks do not load the tenant catalog. Existing assignment/account/hierarchy indexes and new policy-target and pending-request indexes support lookups. It evaluates declarative target sets directly in PostgreSQL and does not run customer JavaScript. Results and counts are persisted instead of being recalculated when a page opens. Production latency at full tenant scale should be benchmarked with representative assignment density and policy counts.

## API and operations

The authorized management API exposes these domain paths under `/api/v1`; HTTP and MCP invoke the same handlers:

- `GET segregation-of-duties/policies?search=...&page=0`
- `POST segregation-of-duties/policies` and `POST segregation-of-duties/policies/:id`
- `POST segregation-of-duties/scans`
- `GET segregation-of-duties/findings?page=0`

Policy commands accept `name`, `description`, `active`, `left` and `right`. Each target has `targetType` (`role` or `authorization`) and `targetId`. Updates require the current `version`. All configuration, scans and findings require tenant administration permissions. All new tables enforce tenant RLS, composite tenant foreign keys and audit attribution.

Apply migrations and run the separate worker before using evaluations. The new `duty_scan` scheduled task kind uses the existing durable scheduler. Interactive request enforcement runs in the API transaction and does not wait for a scan.
