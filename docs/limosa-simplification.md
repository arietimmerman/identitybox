# Identitybox frontend and application simplification

Implementation baseline: `57a035a2bd3ee954bae9f6d3029e47eeb142e346`.
The working tree was clean at that commit; its branding and marketing changes
were preserved. No migration, public API removal, framework change or deployment
is part of this work.

## Changes

- Shared paginated selection dialogs now serve identity/workgroup ownership,
  included roles, role entitlements and certification scope membership. Domain
  keys, account-type compatibility, selections and limits remain caller-owned.
- Shared async resources handle detail/preview responses in identity selection,
  roles, request insight, reviewer reassignment, fulfillment and report navigation.
  Scoped queries reject stale responses and stop publishing after disposal.
- Accounts and Workgroups use focused directories over the existing reporting
  engine. Advanced authoring moves to Search & reports. Ordinary directory links
  retain filters and page; advanced definition links preserve the complete query
  when opening the report editor. The browser expression editor is removed;
  backend expression support and saved definitions remain.
- `useDraft` records explicit projections for application, role and identity
  configuration edits. Native labeled fields, text buttons and editor action bars
  share small components. Complex editors remain domain-specific templates.
- The workspace outlet uses an exhaustive page registry and passes only each
  page's declared context props. Login, manager and consent entry flows remain
  explicit. Shared pagination predicates retain each API endpoint's existing
  bounds, coercion policy and error messages.

## Measured reduction

Counts include new shared production code and exclude tests, documentation,
assets, generated schemas and migrations. Formatting both revisions with the
same repository Prettier settings produces the same totals as the physical-line
comparison; no formatting-only savings are credited.

| Source | Before | After | Net reduction |
| --- | ---: | ---: | ---: |
| Frontend | 30,023 | 29,463 | 560 |
| Handwritten API | 30,547 | 30,527 | 20 |
| Total | 60,570 | 59,990 | 580 |

The initial consolidation measured 381 fewer lines before the final standard-button
pass. The final result is **580 fewer lines (0.96%)**, substantially below the
5,000–7,000-line estimate. That estimate was too optimistic: moving directory
behavior into its own component and adding shared primitives offsets much of the
deleted code. Shared fields and buttons primarily remove repeated implementation
choices rather than large amounts of source. The frontend has 136 source files,
up from 125; this is consolidation of behavior, not a reduction in file count.

This implementation does **not** meet the original significant line-reduction
ambition. Further large savings are not established by this work and should not
be claimed without another concrete design and measurement. Supported governance
features, connectors and runtime/security boundaries were retained rather than
removed to meet a line-count target.

## Validation

Validation uses separate restricted/application and administrator database roles,
with fresh disposable PostgreSQL for the complete test run. Browser checks use
John Doe in a separate synthetic tenant/database, through the real API.

- Root `npm run build`: passed. Vite retains its large-chunk warning.
- Root `npm test`: 443 API, 19 transform-runner and 166 frontend tests passed;
  zero failures and zero skips. Includes disposable PostgreSQL and live gVisor
  batch, capability-denial, timeout and recovery checks (`TEST_GVISOR=1`).
- API and frontend formatting checks and `git diff --check`: passed.
- Marketing tests: 3 passed, zero skips; release index regenerated.
- Chromium: development login as John Doe; Accounts, Workgroups, Applications,
  identity configuration, Roles, reviews, campaigns, fulfillment (personal and
  administration), requests, approvals, request administration, reports and login
  security loaded without browser exceptions or HTTP 5xx. Directory filters carry
  into reports; report execution and advanced columns work. Entitlement search,
  Escape and focus restoration passed. Dedicated OAuth consent denial preserves
  the OAuth redirect; logout returns to login. Desktop/mobile directory captures
  were produced using synthetic data.

Browser page-load checks are not full end-to-end verification of every editor,
review decision or fulfillment operation. Tenant switching was not separately
browser-tested. External provider sign-in, email delivery, live connectors and
deployment were not exercised. Automated tests cover additional navigation,
tenant isolation, saved reports, filter/query behavior, mutation failures and
version conflicts; they do not establish those external integrations work live.

The first database run identified two stale test assumptions: the identity-owner
fixture omitted the required identity category, and the history-policy inventory
did not identify the existing separate tenant-lifecycle audit. The corrected tests
preserve their assertions and add lifecycle request/completion attribution,
event isolation, forced RLS and denial of direct application-role writes. A
reused test database subsequently produced a fork uniqueness conflict; final
acceptance therefore uses a fresh database rather than reusing test state.
