# Product guide

Identitybox helps an organization answer four questions: who is governed, what access they have, what access they should have, and whether approved changes actually reached the target system. It combines inventory, policy, human decisions and execution evidence within a tenant boundary.

## Users and workflows

Employees request access and complete their assigned work. Managers, application owners and workgroups approve requests, review access and fulfill manual tasks. Tenant administrators configure sources, policies, workflows and scheduled processing. Keep personal work separate from administrative configuration in navigation and permissions.

A typical flow is:

1. An administrator configures an HR source and target applications, account schemas and identity mappings.
2. Aggregation imports accounts and entitlements. Correlation links accounts to identities; unmatched accounts remain visible for manual resolution.
3. Identity refresh applies mappings and ordered rules. Role evaluation records intended assignments; lifecycle and provisioning policies determine required account/access changes.
4. A person requests additional access. Eligibility, approval workflows and segregation-of-duties checks govern the decision.
5. Durable workers execute connector operations or create manual fulfillment work. Read-back and subsequent observations establish whether the requested access exists.
6. Reviewers certify access. Revocation decisions flow through removal and fulfillment, retaining review and execution evidence.

Aggregation reads application inventory. Identity refresh recalculates identity data and configured policy effects. Provisioning writes intended changes. They have different triggers and histories; do not collapse them into a single synchronous refresh action.

## Vocabulary and boundaries

| Concept | Meaning |
| --- | --- |
| Tenant | Organization boundary for data, configuration, authentication and audit attribution |
| Identity | Governed person or other subject, classified by a configurable identity type |
| Application | Connected system instance and its account/entitlement namespace |
| Account | Application-local record, possibly uncorrelated; an identity may have multiple accounts |
| Authorization / entitlement | Application access item such as a group, permission or license |
| Role | Bundle of entitlements and other roles, with manual or rule-based assignments |
| Assignment | Intended access with provenance and validity; independent grants can overlap |
| Observed membership | Evidence of an account's access from the target system |
| Access request / approval | A proposed change and its decision; not proof of execution |
| Provisioning / fulfillment | Execution, manual tasks and verification of a desired change |
| Certification | Review decisions over captured scope with tracked remediation |
| Login user / platform permission | Authentication and effective authority within Identitybox |

The built-in Identitybox application governs platform access through the same catalog and provisioning flows. Business-role membership alone is not an authorization shortcut. Linked login accounts and effective provisioned platform memberships determine runtime access.

## Product constraints

- Preserve tenant isolation in services and PostgreSQL RLS, plus original/effective actor attribution during impersonation.
- Keep histories sufficient to distinguish policy intent, approvals, connector attempts and target observations.
- Use server-side search, filters and pagination for catalogs, selectors and membership lists. Avoid loading a tenant's entire directory in the browser.
- Run bulk work durably through PostgreSQL with bounded memory, retry/recovery semantics and explicit progress. Customer JavaScript remains isolated with execution limits.
- Favor known attribute pickers, visual editors and progressive disclosure while retaining valid arbitrary values where supported.
- Treat external systems as fallible: retries, partial failures, multiple accounts and overlapping grants are normal cases.

## Reading implementation evidence

The [documentation index](README.md) maps features to guides. Domain services and their tests establish current behavior; migration history and older design proposals explain evolution. Historical scope statements and proposed next steps are not a current feature inventory. Test files describe checks that can be run, not proof they passed in a particular environment.
