# Identity and account type governance

Identity types describe governed subjects; account types describe native application
objects. Account correlation identifies the subject represented by an account.
Accountability is a separate person/workgroup relationship and does not grant the
owner access or correlate the workload's accounts to the owner.

Identity types, ownership tasks and compatibility rules are part of the fresh-install baseline, with tenant-scoped references, auditing and RLS. Type compatibility and role eligibility are unrestricted unless configured.

## Identity refresh tasks

Tasks offers a refresh per identity type for its active identities. Refresh applies
source attribute mappings and transforms, followed by saved attribute calculations, using account data already stored in Identitybox. Aggregate applications
first when fresh source data is required.

Refresh also queues updates for applicable enabled attribute sync targets or account
provisioning policies. Configure outgoing sync mappings beside identity attribute
sources in Identity configuration → Attributes → Targets. Attribute rows and
the editor summarize source and target relationships, including target account type,
field and per-target enabled state. Sync is stored and enabled independently of the Update
provisioning policy. The worker combines sync fields and Update policy fields for
existing accounts; sync does not create missing accounts. Update policy fields take
precedence for duplicate targets. Changes to identity data trigger background
role assignment rule evaluation, which reconciles rule-based assignments and can
queue access provisioning. An unchanged identity does not trigger role reevaluation.

A successful refresh task records completion of identity processing, not completion
of downstream role evaluation or provisioning. Inspect the identity's provisioning
history for account and access outcomes. The Tasks page includes expandable help
explaining these boundaries.

## Identity types and ownership

Administration → Identity configuration → New identity type offers Person,
Workload, Device and Other templates. The category determines the relationship:

- **Person (human):** a manager, who must be another human identity in the same tenant.
  An unknown or absent manager is allowed, including for top-level executives. Humans
  cannot have an accountable identity owner or require ownership.
- **Workload, Device and Other (non-human):** an accountable human identity or workgroup
  owner. Non-human identities cannot have a manager. Workload and Device templates
  require ownership; requirements remain configurable for non-human types. Individual
  owners must be active people in the same tenant; workgroups must exist in that tenant.

An identity cannot manage or own itself. Application, account, role and entitlement
ownership remain independent of the person's reporting line. A contractor's sponsor can
be described separately; sponsorship is not inferred from ownership or manager links.

Use the **Manager** tab on a human identity to select or clear its manager. Its link to
owned identities lists the non-human identities for which that person is accountable.
Use **Ownership** on a non-human identity to select its human or workgroup owner. The
directory has server-side category, ownership and owner filters; **Non-human identities
without an owner** excludes humans, and **Inactive owner** identifies succession issues.
When a person becomes inactive, their owned identities stay active. A durable ownership
reassignment task is opened for each dependent identity. Tasks → Ownership reassignment
lists these tasks with server pagination. Tasks older than seven days are marked as
needing escalation; saving a new active owner resolves the task. Escalation is an
operator-visible flag, not an automatic email or ownership transfer. Workgroup owners
provide continuity when individual members leave.

The management API validates these relationships, and PostgreSQL triggers enforce the
same category boundaries on direct and background writes. Reassign incompatible links
before changing an identity or type category. Changing a type to non-human is blocked
while identities of that type serve as managers or individual owners.

Apply migration `1790000007000-identity-relationships` before deploying. It clears
existing human-owner links, non-human manager links, and manager links to non-humans;
removes human-type ownership requirements and default owners on human identity sources;
and resolves obsolete human ownership-reassignment tasks. Changes retain audit history
with a migration actor. It never turns an owner into a manager automatically. Missing
managers remain valid. Typed source settings offer default owners only for non-humans.

Access request policy can explicitly authorize owners and members of owning
workgroups to request access for their subjects. Approval workflows can resolve
"Accountable owner of the identity receiving access" separately from the access
owner or manager. Existing requester and approver eligibility rules still apply.
Certification campaigns can use accountable identity owners for non-human subjects or managers for humans. An absent relationship requires administrator resolution; one relationship never substitutes for the other. A workgroup with one
eligible active independent member resolves to that reviewer; ambiguous or absent
reviewers require administrator resolution. Campaign snapshots retain identity type
and accountable owner IDs as well as existing assignment and account observations.

## Application configuration

Under Object types, choose the native account or entitlement type:

- **Attributes** describes its schema.
- **Settings** configures its name, account purpose and compatible receiving account
  types for entitlements.
- **Identity linking** configures compatible identity types, ordered correlation
  rules and an optional authoritative source for each account type.
- **Collection and operations** configures aggregation and provisioning requests.

Leaving compatibility selections empty preserves unrestricted behavior. Unknown
configured types are rejected. Correlation applies the compatible identity scope
before deciding whether a match is unique. Manual linking enforces the same scope.
Per-type correlation rules override the application rules; multiple matches stop
fallback matching and remain available for manual review.

A typed identity source selects its identity type, display-name/email attributes
and optional default owner. Missing email is valid for workloads. Custom attribute
mappings remain managed in identity configuration. Existing application-level
identity sources remain the fallback for the User account type. Typed source identity
uniqueness is `(tenant, application source, source account type, external ID)`, so
identical IDs in user and service-account collections cannot overwrite one another.
Changing source policy does not migrate existing subjects between identity types.

## Different endpoints and credentials

Each account type can use its own aggregation/create/update/enable/disable/delete
operations. Each entitlement type can use its own aggregation/assign/unassign
operations. Choose a receiving account type in the entitlement operation editor to
configure assignment overrides for that account/entitlement pair. Unconfigured pair
operations inherit the entitlement operations; disabled overrides send no requests.
Native protocol fallback applies only to the standard User/Group pair.

Connection → Additional API connections adds named destinations. A custom operation
selects the default connection or a named connection. Named connections support
unauthenticated, bearer, basic and OAuth client-credential requests. Authenticated
named connections require deployment-approved external credential provider/secret
aliases. These aliases are stored in configuration; resolved credential values are
not stored there or supplied to customer scripts. The default application credential
is never forwarded to a named connection. Each connection confines operation and
pagination URLs to its own base URL. Saved destinations and OAuth token endpoints
cannot change or be removed; credentials may rotate and operations may be disabled.

Vault providers must be allowlisted for the tenant in `CREDENTIAL_PROVIDERS`.
Named connection metadata does not allow tenants to load a provider or specify
arbitrary vault resources. Local secret entry remains available for the default
application connection; named connections currently use vault references only.

## Roles and provisioning

Roles can restrict eligible identity types. An empty selection permits all types.
Included roles must support every identity type eligible for their parent. Request
submission, approval, automatic matching and database role assignment validation
check eligibility. Narrowing eligibility requires incompatible manual assignments
to be removed first. Automatic assignments are reconciled through the existing
PostgreSQL-backed role worker.

Role entitlement entries retain their account-type override, then inherit the
entitlement setting, then the application default. Compatibility checks cannot be
bypassed with an override. Provisioning policies are configured per account type and apply across compatible identity types. Identity lifecycle scopes are configured separately. Reconciliation and request fulfillment check the actual receiving
account type before granting access. Removing access remains possible after an
entitlement's compatibility is narrowed. Overlapping assignment paths remain tracked
independently.

Provisioning policy → Preview provisioning evaluates the draft mapping using a
selected identity through the existing isolated transform service. It shows the
selected account or ambiguity, intended entitlement count, operation support,
missing required fields and mapped values. Secret-like top-level fields are redacted.
Preview sends no provisioning request, creates no account and changes no assignment.
A missing account requires intended access, an active identity, an enabled policy
and a supported creation operation. Multiple accounts still require explicit selection.

## Operational boundaries

Aggregation retains complete-snapshot transactional semantics: a failed collection
prevents the import from committing, including missing-account processing. Named
connections do not introduce partial successful snapshots, delta cursors or streaming
staging. Existing connector record/time limits still apply. Large-directory streaming
and delta synchronization remain separate work; this change does not establish
million-entitlement throughput.

Account purpose currently retains the existing Personal/Service/Shared model.
Independent purpose-based routing within one native account type, per-type governance
default inheritance, credential-expiry inventory, and reviews of uncorrelated observed
accounts are not introduced by this change. Certifications retain their existing
direct-assignment scope and limits. These are extensions to the shared model, not
behaviors implied by categorizing an identity as a workload.


### Attribute sources and outgoing sync targets

Selecting an identity attribute shows its incoming source fields and outgoing destination
fields with application names and status. The Sources and Targets counts open their editors.
The Targets step lists only configured attribute-sync destinations referencing that
attribute, using the same expandable cards as Sources and an **Add application target**
action. Provisioning action mappings remain available under **Provisioning mappings** in
the Targets step and link to application configuration.

Each target expands in place to select its application/account field, configure transformations,
with a **Sync** switch in its always-visible header. The switch can be changed while the
box is collapsed and is persisted with **Save targets**. Saving or removing a target preserves all sibling
mappings and required-field settings, including mappings for the same identity attribute.
A target field already mapped cannot be overwritten here. There is no application-level
attribute-sync switch. **Test with identity** evaluates the current draft without saving or
writing accounts, including when sync is off. Scripts with implicit dependencies
are not attributed to an individual attribute unless they declare its input path.

## Attribute configuration workflow

Selecting an attribute opens Sources directly. The responsive Sources → Identity attribute →
Targets flow is the sole navigation inside the attribute editor, with the current step highlighted.
The middle step opens attribute properties. The separate attribute tabs and overview have been
removed. Source drafts remain available when switching steps, and unsaved target changes are
protected by the existing discard confirmation. **Preview identity value** in Sources opens a
read-only dialog using the saved sources; per-source and per-target draft tests remain in their
mapping editors. Type category and ownership settings belong only to identity type settings.

Target mapping editors initially show mappings that explicitly reference the selected
attribute, either as their source or a named transformation input. Other mappings remain
preserved when saving and can be managed from their own attributes. New mappings start with the
selected identity attribute as their source. Sync enablement belongs to each destination
field mapping. Arbitrary transformation dependencies cannot be inferred reliably, so they
are not presented as exhaustive.
Provisioning-policy targets are labeled separately and remain configured in applications.
The canonical format requires an explicit boolean on every mapping and performs no normalization on read. Initialize the current fresh-install baseline; earlier schemas require explicit recreation.

Source and target field mappings use the same expandable mapping cards and account-field
control (schema search plus custom paths). Collapsed cards show the incoming account field →
identity attribute or identity attribute → outgoing account field. Target subtitles show only the identity-to-account-field flow; the header switch shows
sync state. Account types are labeled in the application picker rather than included as
unexplained keys in the subtitle.
Application selection uses the same searchable application picker on both sides. Source order
continues to determine fallback priority. Each target is a single application/account-type/field
mapping with its own sync setting. Sources and targets both offer focused draft tests.

Expanded sources and targets share a compact Application / Account attribute / Transformations
row, with small labeled icons. Application search/pagination and account-type selection live in
the application dialog. The attribute dialog retains schema search, custom paths and path help.
The transformations button shows the step count and opens the full existing transform editor;
it no longer shows a separate summary panel in these rows. The row stacks on narrow screens.
Closing a picker retains the draft; the normal Save sources / Save targets actions persist it.

There is no separate Refresh plan tab. Optional post-source calculations are configured per
attribute under **Identity attribute → Calculated value**. This retains existing ordered rules
and their application/identity inputs without exposing a separate job configuration screen.
Saving a calculation preserves all other attributes' rules and their order, with the existing
version check. Closing the dialog retains its draft; leaving the attribute asks before discarding
unsaved changes. Run, schedule and monitor refresh jobs on **Tasks**.

## Effective desired access

Provisioning and the identity access view share the SQL calculation in
`modules/provisioning/access-calculation.ts`. Active assignments contribute during
`[valid_from, valid_until)`. A role assignment contributes only when the identity's
current type is eligible for that role and every included role. Distinct assignment
origins remain separate; duplicate inheritance paths collapse, and execution
targets are deduplicated by entitlement and account type. Account-type precedence
is role-entitlement override, entitlement configuration, application default
(the required `defaultAccountType` field).

An active, currently valid but ineligible role assignment remains visible as
**Not effective**, with an explanation, zero coverage counts, and inclusion in
**Needs attention**. It contributes no desired access. A separate effective grant
can still justify the same entitlement. Observations remain independent; membership
supported only by an ineffective assignment appears outside assignments. Coverage
is entitlement-level evidence on active accounts, not proof that every account
target was fulfilled. Reading this view never revokes assignments or queues work.

This calculation describes current effective grants. Reconciliation scope must
include subjects whose access may need removal; request previews describe proposed
access; certification preserves snapshots; segregation-of-duties has its own
evaluation scope. Those calculations intentionally remain separate. No migration
is required; deploy the backend's additive role fields before the updated frontend.

### Canonical policy scopes

Account operation mappings are unique by account type and apply to compatible
identity types. Lifecycle scopes explicitly pair identity and account types, with
no hidden status actions. Attribute-sync scopes use an explicit identity type or
null for all compatible types. Editing a concrete identity type expands a wildcard
scope to the currently configured compatible identity types before replacing the
selected scope. No new policies or defaults are inferred on reads. Full-document
saves require every section and use application-version conflict detection.

For person identities, manager selection and saving are part of the Profile tab, alongside identity attributes. There is no separate Manager tab. Existing ownership-tab links for people return to Profile. Non-person identities retain their Ownership tab for accountable owner management.
