# Workspace navigation

The workspace separates personal work from tenant administration. After login, administrators default to Dashboard and regular users default to Request access in My work. Explicit page links remain respected, subject to the existing access checks; the initial Administration destination is Dashboard. Administrators can switch areas without losing their last destination in either area during the session. The navigation model in `apps/web/src/app/navigation.ts` owns page labels, groups, stable URL hashes and area membership.

Workspace pages show the navigation group in sentence case above the primary heading. Detail views use the record name when available. Identity profiles and account details can use the record type as their context label.

| Area | Group | Destinations |
| --- | --- | --- |
| My work | My work | Request access, Approvals, Access reviews, Fulfillment tasks, Notifications |
| My work | Reference | Shared directory |
| My work | My account | Login & security |
| Administration | Overview | Dashboard |
| Administration | Identity management | Identities, Workgroups, Identity configuration, Lifecycle |
| Administration | Applications & access | Applications, Accounts, Entitlements, Roles |
| Administration | Requests & fulfillment | Access requests, Request configuration, Access fulfillment |
| Administration | Governance | Review campaigns, Segregation of duties |
| Administration | Operations & audit | Tasks, Search & reports, Object history |
| Administration | Security & integrations | Identity providers, Credential providers, Platform permissions, OAuth clients |

Request access includes request history and removal requests. Shared directory exposes records granted through platform permissions; it is not a list of the person's application access. Platform permissions are entitlements of the built-in Identitybox application and can be included in regular roles. The Platform permissions page links to those governance flows and configures scoped capabilities and tags. Tasks remains the place to run, schedule and monitor background jobs.

Access reviews and Fulfillment tasks use `scope=mine`, including for administrators. Review campaigns and Access fulfillment use the broader authorized view. Filtering happens on the server before pagination and counts. `scope=all` never elevates a non-administrator's permissions; action authorization is unchanged. Personal review pages omit campaign creation, export, reassignment and closure controls. Personal fulfillment pages omit administrative account selection and retries.

Existing catalog/detail hashes remain valid. Identity configuration now has a dedicated `#identity-configuration` route, and campaign administration uses `#certification-campaigns`. `#certifications` remains the reviewer's destination. Unauthorized admin links return to Request access. The shell hides navigation before authentication and provides a mobile menu, current-page markers, breadcrumbs, page titles and a skip-to-content link.

The shell uses Bootstrap 5 navigation, breadcrumbs, buttons and layout utilities. The header groups workspace tools in a subtle rounded toolbar with consistent icons, button sizes and keyboard focus indicators. Public demo and Sandbox appear as subtle status pills beside the tenant name. The Make this yours action sits after the workspace tools as the primary action, aligned with the toolbar height and corner radius. The Public demo pill includes a globe icon; on small screens the primary action aligns right while the tools retain their natural width. Log out remains separate from workspace tools, and controls wrap on narrow screens. Impersonation keeps its searchable identity dialog and visible session banner. Header styling is scoped to the shell; legacy global sidebar/header rules were removed to avoid styling nested page headers and side panels.

## Organization and interaction

Administration groups follow the work administrators do: manage identities, connect applications and model access, oversee requests and delivery, govern access, operate/audit the service, and secure Identitybox itself. Domain configuration lives beside its related operational pages. Governed roles and entitlements remain separate from Identitybox login and platform permissions. My work remains a separate area for personal approvals, requests, reviews and fulfillment.

Dashboard is a direct link above the grouped administration pages. Its label aligns with the group headings; only nested group destinations receive an indentation guide. The [administration dashboard](administration-dashboard.md) explains its metrics and recording boundaries. The active administration group opens automatically, including on direct links and browser back/forward navigation. Other groups can be expanded independently with keyboard-accessible buttons. **Find a page** filters menu destinations and group descriptions, revealing all matching groups; clearing the search restores the group expansion state. Search resets on page/area changes. The personal menu remains fully expanded. The shell retains mobile navigation, active-page markers, breadcrumbs and existing hashes, so saved links keep working.

The organization is informed by [SailPoint's Access Model](https://documentation.sailpoint.com/saas/help/access/roles.html), [Identity Management](https://documentation.sailpoint.com/saas/help/identities/control_panel.html) and [Connections](https://documentation.sailpoint.com/saas/help/sources/index.html), alongside [Microsoft Entra's governance capabilities](https://learn.microsoft.com/en-us/entra/id-governance/governance-dashboard) and [Okta's governance features](https://help.okta.com/oie/en-us/Content/Topics/identity-governance/iga.htm). Identitybox uses its own application and entitlement vocabulary and supported features rather than copying another product's full menu.

## Validation

Navigation component tests cover grouping, search, active-group expansion, personal/admin separation, and stable nested/query hashes. Build and component tests do not establish browser appearance or live-service behavior. Earlier shell browser checks with mocked responses covered desktop/mobile navigation, area switching, authorization redirects and logout; these are historical evidence, not verification of this menu revision.
