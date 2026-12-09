# Application account schemas

Each application has an `accountSchema`, grouped by its stable account type keys.
Fields describe an account path, display label, data type and whether it contains
multiple values. Schemas describe available fields; they do not enforce required
values on imported accounts or replace the provisioning operation's required fields.

Open Configure application → Object types, choose an account type tab, then open
Attributes to review, search, add or remove fields. The plus button at the upper
right adds a type; Settings configures its name, stable key and account purpose.
Attribute lists support search and pagination. Save application persists manual changes. Correlation offers scalar account
paths, identity source mappings offer source attribute paths, and provisioning
policies offer the selected account type's top-level connector attribute names.
Existing mappings and custom paths remain usable. Provisioning can map a complete
object or array through transformations.

Expand Detect account attributes under the selected account type to detect fields.
Detection samples all saved account types and uses the saved connection configuration. It persists detected fields
immediately and updates the application version, without importing inventory,
correlating accounts, applying authoritative sources, changing missing accounts,
or provisioning access. Save connection changes before detecting.

- SCIM and Entra read the first page of each account collection, keeping at most
  100 accounts per collection, and skip group and membership collections.
- Configurable web services run the aggregation response handler for one page per
  configured account collection, keeping at most 100 accounts. Customer scripts
  continue to execute through the isolated transform runner.
- CSV accepts a sample file (existing 5 MiB upload limit), or samples up to 100
  existing accounts per account type when no file is supplied. The sample file is
  parsed with the saved CSV configuration and must satisfy its column requirements.

Successful aggregations also extend the schema using up to 100 accounts per type.
Inference unions observed fields with existing definitions, preserves labels and
unobserved fields, identifies nested objects, and treats arrays as whole fields
rather than generating unstable index paths. Schemas store no sampled values.
Inference is bounded to 500 fields per type and 10 nested levels. Optional fields
missing from the sample can be added manually. Detection is a sample, not a claim
that every possible source field has been discovered.

The authorized `applications/:id/detect-schema` operation is exposed through SCIM
operation discovery; its input is the application's ID and optional CSV text. It
returns the updated application and sampled account count. Application SCIM CRUD
includes `accountSchema` using the existing JSON document encoding. Schema changes
use tenant context, row locking, optimistic version checks and application auditing.

Account schemas are part of the supported baseline.

Entitlement types use the same Attributes editor. Their manually configured fields
are stored in `connectorConfig.objectTypes.entitlements[].schema` and describe
`externalId`, `name`, `description`, `status`, or nested `attributes/...` paths.
They are metadata, not import validation or provisioning requirements; entitlement
schema detection is not provided. Both editors validate unique, safe paths and
limit each type to 500 fields. Type keys stay fixed after saving; renaming a new
account type keeps its unsaved schema attached to it. Removing a type asks for
confirmation and removes its draft schema; server checks still prevent removal
of types used by inventory.

The built-in Identitybox application has a predefined `user` schema for login account
ID, login email, account status and governed identity ID. `attributes/platformEmail`
is the writable login-email field; aggregation returns its current value as well.
The sync editor explains that Identitybox supplies the login email and identity
link automatically from the governed identity, without needing field mappings. Tenant creation initializes this schema, and database validation preserves the required platform fields.

Account attribute inputs offer keyboard autocomplete as well as a searchable picker,
including provisioning targets and record-type source fields. CSV account ID,
username, status, type and membership columns suggest known raw column names while
allowing new names before a sample has been detected.


### Account types in the interface

Applications use a single account type by default. Configure account attributes directly
under **Accounts**; choose **Configure multiple account types** to add distinct personal,
service or shared account configurations. Existing applications with multiple types show
their type tabs automatically. Stable type keys and CSV classification fields remain
available in the expanded configuration.

Single-type applications do not ask for an account type in provisioning, identity attribute
sync, role entitlement routing or lifecycle rules. Provisioning uses the existing default,
and attribute sync uses the sole compatible type. Multi-type applications show the relevant
selectors and policy tabs. Existing explicit routing overrides and type-specific settings
remain editable and are preserved when saving.

## Account entitlement memberships

Account details includes an **Entitlements** section showing application rights
observed on that specific account, including status, privileged markers, source
and last observation time. Names link to entitlement details. Search and pages
of 25 are processed on the server through `GET accounts/:id/entitlements` under
the existing tenant-admin permission boundary. Uncorrelated and inactive accounts
retain their membership evidence. These observations do not imply desired access,
an approved assignment or live target verification.

This account-membership read is also available in the read-only public demo.
