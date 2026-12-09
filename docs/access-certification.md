# Access certification

> API: use `/api/v1/...` for the domain paths below. See the [management API](api.md) and discover methods and schemas at `/api/v1/operations`.

Open **My work → Access reviews**. Administrators can create role membership, direct entitlement membership, or combined campaigns.
Application and identity type are optional filters. Under **Filter identities and
memberships**, select specific identities and/or roles and entitlements using
server-side search and paging. Empty selections mean all matching objects; selecting
only roles includes only those roles, and selecting only entitlements includes only
those direct entitlements. Identity, application, type, and target filters intersect.
Each selection list supports up to 500 objects. Standalone roles can be reviewed
across applications. Choose identity managers as reviewers, or choose an application
and its individual owner, and set a deadline. Creating a draft does not
notify anyone. Launch captures the assignments and sends reviewer notifications.

The first release reviews active, currently valid, direct role and entitlement
assignments, up to 2,000 per campaign. Automatic-rule assignments are excluded.
When an application filter is selected, a role is included if it supplies an entitlement in that application,
including through nested roles. The whole role assignment is reviewed: revoking
it can affect other applications. The launch screen explains this, and each
review displays all of the assignment's entitlements. Campaigns are launched
manually; recurring campaign scheduling is outside this release.

## Review screens and assignment visibility

**My work → Access reviews** opens a personal queue across all active campaigns,
ordered by the earliest deadline. The first review opens automatically. The list
shows the person, access, applications, privilege warning and deadline; the decision
pane explains which assignment is being reviewed, why it was granted and the full
impact of keeping or revoking it. This is certification of existing access, so the
actions remain **Keep access** and **Revoke access**.

Saving a decision opens the next pending review, including across campaign and
page boundaries. **Previous review** and **Next review** move without recording a
decision, and draft comments stay with their review while browsing. Revocation
requires explicit confirmation naming the person and access. A failed decision
keeps the current review open. If saving succeeds but the next read fails, the UI
reports that the decision was saved and offers refresh without repeating it.

Search people, access, applications or campaigns on the server. Results are paged
at 20 items; the browser does not fetch every campaign or review. **Reviewed** shows
completed decisions, including those in closed campaigns, with evidence and
remediation available. An empty filtered result is distinguished from completing
all pending work. On smaller screens, **Browse reviews** switches between the
queue and the current decision. Keyboard users can navigate with the visible
buttons; focus moves to the next review heading after a decision.


**Review campaigns** shows each campaign's named assignees (up to three names and
an additional-reviewer count), deadline, unresolved reviews and missing-reviewer
warnings. Drafts show their reviewer policy and explain that individual assignments
are captured at launch. Campaign details repeat the assignees across the whole
campaign, independently of the current item page. Personal views include only the
signed-in reviewer's assignments and counts.

Each review puts the person, access, assigned reviewer and decision status first.
Privileged access, inactive reviewers and reviews the signed-in user can decide
are marked explicitly. Opening a review shows the entitlements covered and the
Keep/Revoke controls; long entitlement lists show five entries with the remainder
expandable. Revocation still requires confirmation. Optional comments,
assignment provenance, observed accounts, campaign scope/history and administration
controls are available through expandable sections. Decision progress remains
separate from verified application changes. Only the assigned independent reviewer
can decide; administrators and current eligible reviewers can reassign unresolved active reviews.

## Campaign administration

**Review campaigns** provides a searchable, paginated campaign directory. Filter
by Active, Drafts, Closed, Overdue or Needs reviewer, and search by campaign,
application or assigned reviewer (including reviewers beyond the three-name preview).
Active campaigns with missing reviewers appear first, followed by overdue campaigns
with unanswered reviews. Review completion, reviewer coverage and application
verification remain distinct.

Open a campaign to see its progress and use **Resolve assignments** to find reviews
without an active independent reviewer. The Reviews section supports server-side
filters for All, Unresolved, Needs reviewer, Kept and Revoked, plus person, access
and reviewer search. Pagination uses the filtered count; progress and closure
requirements always use the whole campaign. **Scope and history** contains the
scope, reviewer policy, assignees and lifecycle timestamps. Returning to the
campaign directory retains its search, filter and page.

Review details open in the shared dialog. Missing reviewer assignments open the
reassignment form directly; choose an identity or workgroup and provide a reason.
Reassignment retains revision checks and refreshes the current filtered list. Only
active, unresolved reviews can be reassigned. Administrators who are assigned a
review can open their personal Access reviews queue to make decisions.

Campaign creation groups scope separately from reviewer policy and deadline. Drafts
open with their scope visible. Launch requires confirmation before snapshots and
notifications are created. Closure uses a focused confirmation with the full
unresolved count and requires a reason when that count is nonzero, even when a
filter hides unanswered reviews. Closed campaigns retain evidence but offer no
reassignment or review actions. Evidence exports always cover the full campaign,
independent of the current list filters.

## Decisions and evidence

Reviewers see campaigns and items assigned to their active identity or a workgroup
they are eligible to review for. Authentication follows the explicit login-to-identity link;
ambiguous matches cannot decide. Administrator privileges do not bypass reviewer
authorization. No one can review their own access. Missing, inactive, or self
reviewers require administrator reassignment, with a reason. Administrators can
assign an independent individual or workgroup when launch cannot resolve a reviewer.

Keep and Revoke decisions are final. Review snapshots retain assignment
provenance, validity, identity/target labels, inherited entitlements, and observed
account access at launch. Database triggers protect snapshots and finalized
decisions. Reassignment history is retained in audit events and evidence exports.

A changed assignment, expired assignment, or changed role entitlement set cannot
be certified using an old snapshot. The item remains unresolved. Close the
campaign with an explanation and launch a new campaign to review current access.
Review revisions also protect against concurrent reassignment or duplicate
decisions; reload after a conflict.

A Revoke decision authorizes removal directly; no second approval is requested.
It revokes only the snapshotted assignment ID. It never revokes replacements or
other assignment paths. Shared fulfillment logic reconciles current access
requirements, so access still supplied by another grant is retained. Each
application operation is linked directly to its certification item.

**Decisions completed** and **application operations verified** are independent
progress indicators. Connector success and manual attestation do not prove
removal. Existing fulfillment verification requires a fresh source read or, for
manual/remote fulfillment, a successful full aggregation after execution or
attestation. Account ambiguity, failed operations, and manual tasks are handled
in **Access fulfillment**. Campaign closure does not stop pending remediation.

Administrators can export CSV evidence containing campaign metadata, snapshots,
reviewer and decision details, reassignment history, operation expectations,
attestations, verification timestamps, and unresolved items. Spreadsheet formula
cells are escaped. Exports are generated from persisted evidence, not reconstructed
from the current assignment catalog.

## Deadlines and notifications

Launch and reassignment create in-app notifications using the existing email
outbox. The background worker sends reminders once a day for unresolved items
with active reviewers, including overdue items. Notification creation and advancing
the reminder timestamp commit together. Competing workers lock claimed items.
Email delivery uses the configured Scaleway delivery service and retry behavior; without
email configuration notifications remain available in-app and email is marked failed.

Deadlines never automatically approve or revoke access. Administrators can close
campaigns; closure with unanswered items requires a reason and leaves those items
unresolved. A campaign may be fully decided while its remediation is still pending.

## API and upgrade

All routes require tenant authentication. Creation, launch, closure, campaign
options, targets and export also require tenant administrator access. Reassignment,
its preview and its item-scoped picker require either administrator access or the
current independent reviewer (including eligible workgroup members). Decisions
require the assigned independent reviewer even when the caller is an administrator.

- `GET /api/v1/certification-campaigns?offset=0&status=all&search=`: paginated visible campaigns (50 per page) with a filtered `total`. Status is `all`, `active`, `draft`, `closed`, `overdue` or `needs-reviewer`; search is capped at 200 characters.
- `GET /api/v1/certification-campaigns/reviews?status=pending&search=&offset=0`: personal review queue across campaigns (20 per page), filtered total and overall pending count. `status` is `pending` or `reviewed`; search is limited to 200 characters. This endpoint always scopes to the caller's unique active linked identity, including administrators. Pending work excludes closed campaigns.
- `GET /api/v1/certification-campaigns/options`: application and identity-type choices.
- `GET /api/v1/certification-campaigns/targets?kind=role|authorization&applicationId=...&search=...&offset=0`: tenant-scoped membership selection (50 per page).
- `POST /api/v1/certification-campaigns`: `{name, applicationId?, identityType?, membershipType?: "all"|"role"|"authorization", identityIds?: string[], roleIds?: string[], authorizationIds?: string[], reviewerMode, dueAt}`; reviewer mode is `manager` or `application-owner`.
- `POST /api/v1/certification-campaigns/:id/launch`: atomically snapshot and launch a draft.
- `GET /api/v1/certification-campaigns/:id?offset=0&status=all&search=`: campaign, visible review items, filtered item count (`filtered_total`), overall decision counts and remediation counts. Status is `all`, `pending`, `needs-reviewer`, `keep` or `revoke`; person/access/reviewer search is capped at 200 characters.
- `POST /api/v1/certification-campaigns/:id/items/:itemId/decision`: `{decision: "keep"|"revoke", comment?, version}`.
- `GET /api/v1/certification-campaigns/:id/items/:itemId/reviewer-options?kind=all&search=&offset=0`: names and IDs of replacement candidates, 50 per page; kind is `all`, `identity` or `workgroup`.
- `GET /api/v1/certification-campaigns/:id/items/:itemId/reviewer-options/:kind/:targetId`: resolve a selected replacement.
- `POST /api/v1/certification-campaigns/:id/items/:itemId/reassignment-preview`: exactly one of `reviewerIdentityId` or `reviewerWorkgroupId`; returns eligibility.
- `POST /api/v1/certification-campaigns/:id/items/:itemId/reassign`: exactly one of `reviewerIdentityId` or `reviewerWorkgroupId`, plus `comment` and `version`.
- `POST /api/v1/certification-campaigns/:id/close`: `{comment?}`; required if reviews remain unresolved.
- `POST /api/v1/certification-campaigns/:id/export`: `{csv, filename, total, executedAt}`.

The fresh-install baseline includes audited, tenant-isolated campaigns and items,
certification links to operations and notifications, and restricted worker discovery.
Launch acquires a shared tenant governance lock before capturing its snapshot;
conflicting writers use the same tenant key exclusively. Decisions also lock the
reviewed assignment. Campaign limits remain bounded; larger limits require separate
performance validation.

## Validation

From `apps/api`:

```sh
node --require ts-node/register test/certifications/certifications.test.ts
node --require ts-node/register test/certifications/certifications.integration.test.ts
```

The integration test needs `TEST_ADMIN_DATABASE_URL` and `TEST_DATABASE_URL` for a
disposable PostgreSQL database initialized with `database/init.sql`. It covers
nested-role scope, automatic-role exclusions, cross-tenant isolation, reviewer
permissions, self-review, immutable evidence, reassignment, concurrent decisions,
overlapping grants, manual fulfillment, fresh source verification, reminders,
closure, and export. Without both variables it skips explicitly.

Browser acceptance: create and launch campaigns; sign in as their reviewer; inspect
the automatically opened review; keep access and verify advancement across campaigns
and pages; search; navigate back without deciding; check draft comments and Reviewed; confirm a revocation; check fulfillment progress; resolve
a missing reviewer; close with unresolved items; export evidence. Check keyboard
navigation, mobile width, stale revisions, and errors. Live connector execution
requires connector credentials and an environment capable of reaching the target.

Membership filters and optional application/identity-type scope are persisted. Reviews still cover
active direct assignments; inherited entitlements and rule-generated memberships
cannot be revoked independently through these campaigns.

### Reassigning individual reviews

Administrators and the current assigned reviewer can use the small **Reassign reviewer** icon beside the current
assignee in an unresolved row or its details. The icon has a tooltip and an accessible
label identifying the current assignee. The shared searchable picker supports identities and workgroups.
Before saving, an eligibility preview shows the destination, eligible reviewer
count and up to three names. An individual must be active, independent of the
reviewed person and linked to an enabled sign-in user. A workgroup must have at
least one such member. The current assignee cannot be selected again.

A workgroup assignment is one shared review: any currently eligible member can
decide it, and the first valid decision completes it for everyone. Membership is
checked again when deciding; removing a member removes their pending work and
decision authority. The person whose access is under review cannot decide, even
as a workgroup member. Completed evidence records the individual decision-maker
and workgroup name at decision time. That decision-maker retains access to their
completed evidence after leaving the group.

Reassignment requires a reason and the item's current revision. Completed reviews
and closed campaigns cannot be reassigned. Audit history records both identity and
workgroup changes; CSV exports include the assigned group and actual decision-maker.
Eligible new reviewers receive notifications and subsequent reminders. Groups
without eligible members appear under **Needs reviewer**. Personal queues and
campaign counts include shared assignments without duplicating review items.

The API and reminder worker must run the same schema revision.

Reviewers can also reassign from **My work → Access reviews**, using the icon beside
the current assignee. Eligible current workgroup members have the same capability.
The replacement picker is scoped to that review; it does not grant access to admin
directories. Saving requires a reason and the current item revision, checks
assignment authority again, notifies eligible replacements and refreshes the queue.
An outgoing reviewer loses access unless they are still eligible through the new
assignment. Campaign creation, launch, closure and evidence exports remain admin-only.
