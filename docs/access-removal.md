# Access removal requests

> API: use `/api/v1/...` for the domain paths below. See the [management API](api.md) and discover methods and schemas at `/api/v1/operations`.

Open **Request access → Remove access**, choose yourself or an eligible colleague, and select direct assignments to remove. Review the selected assignments before submission. Removal requests use the same self/delegation permissions as grants and can be cancelled while pending.

The list explains each assignment's source. Automatic rule assignments cannot be removed through this flow; change the originating rule. Inherited access lists the role granting it. Multiple grants are independent: removing one assignment does not deny access supplied by another role or assignment. Approval snapshots exact assignment IDs and never revokes replacements created later. Already-revoked or expired assignments are treated as already satisfied, while reconciliation checks current requirements.

Administrators configure **Request configuration → Requestable catalog → Request action → Remove access** independently from **Grant access**. The **Approval workflows** section on role and entitlement details also configures these bindings, with a separate save for each action. Choosing **Not requestable** removes only that action's binding. Removal can be configured for inactive catalog items as well. An active removal workflow must exist before submission. Migration initially copies existing grant workflow bindings once; subsequent edits do not affect the other action.

Workflow approval and notification steps can select individual identities or workgroups through the searchable principal picker. Workgroup membership resolves when a step starts. Approval includes active members with an enabled login linked to their identity, excluding the requester and subject; duplicate approvers receive one task. Serial steps require every resolved member, while parallel steps use their everyone or first-response policy. Missing workgroups and approval entries with no eligible members stop the request rather than bypassing review. Pending requests retain their saved workflow steps; changes to a binding affect new requests.

Approval and request notifications explicitly identify removals. **My requests** displays the approval outcome, assignment explanation and linked fulfillment states. **Access fulfillment** provides application operations, manual tasks, retries, account selection and evidence. See [provisioning](provisioning.md).

## Request and approval presentation

Request listings, personal requests, request details and approval work items prioritize **Requested for → Requested access → Requested by**. Each recipient stays paired with their access item; emails and access types provide secondary context. Grant/removal and approval status remain visible. Request comments stay close to the item to support decisions, and approval controls are grouped beneath that context. Pending approvals use a compact queue beside a focused decision panel, consistent with access reviews. The action explicitly distinguishes granting access from approving removal; this is a workflow-step decision rather than recertification of current access.

The administrator listing uses one row per recipient/access item with an explicit **View request** action, retaining server-side search, filters and pagination. Request IDs and technical workflow references are available in secondary details. Request details surface approval progress, currently assigned approvers, and application verification separately. Workflow history, individual fulfillment operations, and technical references are available in expandable sections; approval is not evidence that access was provisioned.

Approvers can select **View role details** beside a requested role to open a read-only overlay without losing their decision comment. It shows the current description, status, owners, included roles and entitlements with their applications and granting role. Search and pagination run on the server (25 rows per page), and nested roles are traversed with cycle-safe deduplication. Contents describe the current configuration, not a submission snapshot or provisioning evidence. The approval-scoped `GET access-requests/approvals/:id/role` endpoint permits only the assigned approver or a tenant administrator; it does not grant general role-directory access or expose role members or assignment rules.

Approvers can switch between **Pending approvals** and **My decision history**. History contains only their own approved/rejected work items, ordered by decision time (newest first), with decision comments and timestamps. It offers approved/rejected filters and server-side pages of 25; direct approval inspection retains the history filter/page on return. Historical items have no decision controls, and their personal decision is distinct from the overall request outcome. `GET access-requests/approval-history?status=approved|rejected&offset=0` derives the approver from the authenticated user's linked active identity; omitting status returns both outcomes.

## API contract

Existing `POST /api/v1/access-requests` clients default to `action: "grant"`. Removal requests use one identity and one or more targets, each with explicit assignment IDs:

```json
{
  "action": "remove",
  "identityIds": ["identity-uuid"],
  "targets": [{
    "targetType": "role",
    "targetId": "role-uuid",
    "assignmentIds": ["assignment-uuid"]
  }],
  "comment": "No longer needed"
}
```

`GET /api/v1/access-requests/removable/:identityId` returns authorized direct assignments, eligibility explanations, and inherited role paths. Grant/removal bindings use `action` on `GET /api/v1/access-request-admin/bindings` and `POST /api/v1/access-request-admin/bindings`; omission defaults to `grant`. Request and item responses include `action`, and item responses expose linked `fulfillment` operations without connector secrets or payloads.

Run the additive migration before deploying. No historical operation is retroactively marked verified.

## Focused approval queue

**My work → Approvals** opens the oldest pending approval, showing the recipient,
requested access, requester, request comment and workflow step. Approve saves and
opens the next item; Reject asks for confirmation first. Optional decision comments
are retained while moving between items and after a failed save. Rapid second
clicks cannot decide the following approval. A saved decision is distinguished
from a subsequent queue refresh failure.

The queue supports server-side search by recipient, requester, access, application
or request comment, and pages of 25. On small screens, Browse approvals toggles
between the queue and decision panel. Role details remain available on demand.
History and direct approval links retain their existing permissions and read-only
states; approval outcomes remain separate from provisioning.

`GET access-requests/approval-queue?search=&offset=0` returns `items`, filtered
`total`, overall `pending`, `offset` and `limit`. It resolves the caller's active
identity, requires pending request/item/approval states at the current step, and
does not expand administrator decision authority. The existing approvals endpoint
remains available for existing clients.

Decision history uses the same compact list and focused detail layout as the pending
approval queue. The selected decision's outcome, timestamp, workflow step and comment
appear first, with requester, recipient and access context below. Overall request
outcome remains separate. Previous/Next decision and server-side pages of 25 allow
browsing without opening every record; Approved/Rejected filtering resets pagination.
On narrow screens, Browse decisions switches between list and detail. History is
read-only, while View approval item preserves the history filter and page for return.

Approval queues, decision history and access reviews share the same responsive
list/detail layout and tab styling. Selected rows use a subtle background with a
leading accent and visible keyboard focus. The list width is bounded so decisions
retain space; long names and references wrap within their panel. Request context
adapts to panel width rather than the full viewport. Mobile users switch explicitly
between the list and detail.
