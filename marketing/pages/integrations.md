---
title: "Enterprise integrations"
description: "Connect Microsoft Entra ID, Workday, SAP SuccessFactors and enterprise applications to identity governance."
permalink: "integrations.html"
route: "/integrations"
cta: true
aiBridge: true
---

{% from "components/screenshot.njk" import screenshot %}

<section class="integration-hero">

<div>

<p class="eyebrow">ENTERPRISE APPLICATION INTEGRATIONS</p>

# Your enterprise.<br><em>Connected by identity.</em>

<p class="lede">Bring workforce data, directories and business applications into one access picture. Start with the systems your organization already runs.</p>

<div class="actions">

<a class="button" href="#enterprise-systems">
Explore integrations ↓
</a>

<a class="textlink" href="/contact">
Discuss your landscape →
</a>

</div>

</div>

<figure class="integration-map" aria-labelledby="integration-map-title">

<figcaption id="integration-map-title">
FROM PEOPLE TO APPLICATION ACCESS
</figcaption>

<div class="map-source-pair">

<div>

<span class="integration-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 5a3 3 0 0 1 0 6m2 10v-3a6 6 0 0 0-2-4"/></svg>
</span>

<b>
Workday®
</b>

<small>
Workforce data
</small>

</div>

<div>

<span class="integration-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 5a3 3 0 0 1 0 6m2 10v-3a6 6 0 0 0-2-4"/></svg>
</span>

<b>
SAP SuccessFactors
</b>

<small>
HR records
</small>

</div>

</div>

<div class="integration-wire">

<span>
Import & correlate
</span>

<span aria-hidden="true">
↓
</span>

</div>

<div class="integration-hub">
<img src="/brand/limosa-bird.png" width="62" height="48" alt="">
<div>

<b>
Limosa Identitybox
</b>

<span>
Inventory · Policy · Decisions · Evidence
</span>

</div>

</div>

<div class="integration-wire">

<span>
Govern & provision supported access
</span>

<span aria-hidden="true">
↓
</span>

</div>

<div class="map-targets">

<span>
Microsoft Entra ID
</span>

<span>
Salesforce
</span>

<span>
ServiceNow
</span>

<span>
Snowflake
</span>

</div>

<p class="diagram-note">Illustrative architecture · configure each connection and policy.</p>

</figure>

</section>

<section id="enterprise-systems" class="enterprise-section">

<div class="section-heading">

<div>

<p class="eyebrow">START WITH YOUR CORE SYSTEMS</p>

## Workforce context.<br>Directory reach.

</div>

Connect HR records to governed identities, then manage supported account and access changes in your directory.

</div>

<div class="enterprise-grid">

<article class="enterprise-card directory-card">

<span class="integration-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="6" rx="1"/><rect x="2" y="16" width="7" height="6" rx="1"/><rect x="15" y="16" width="7" height="6" rx="1"/><path d="M12 8v4H5v4m7-4h7v4"/></svg>
</span>

<p class="integration-kicker">DIRECTORY & ACCESS</p>

### <a href="/integrations/entra">Microsoft Entra ID ↗</a>

Bring directory accounts and entitlements into governance through Microsoft Graph. Configure supported account lifecycle and membership operations.

- Import accounts and access inventory
- Create, update and manage account status
- Assign and remove supported memberships

<div class="integration-detail">

<b>
Connection requirements
</b>

Configure directory trust and Graph admin consent. Built-in workload identity federation is available alongside client-secret authentication.

</div>

<span class="capability-label">
Inventory + provisioning
</span>

</article>

<article class="enterprise-card">

<span class="integration-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 5a3 3 0 0 1 0 6m2 10v-3a6 6 0 0 0-2-4"/></svg>
</span>

<p class="integration-kicker">WORKFORCE SOURCE</p>

### <a href="/integrations/workday">Workday® ↗</a>

Use a web-service-enabled custom report to bring worker records into your identity governance process.

- Read a complete worker report
- Map a stable worker identifier
- Include inactive workers in the source

<div class="integration-detail">

<b>
Connection requirements
</b>

An integration user and a complete report with the fields you need. Configure identity mappings and correlation in Identitybox.

</div>

<span class="capability-label">
Read-only HR import
</span>

</article>

<article class="enterprise-card">

<span class="integration-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 5a3 3 0 0 1 0 6m2 10v-3a6 6 0 0 0-2-4"/></svg>
</span>

<p class="integration-kicker">WORKFORCE SOURCE</p>

### <a href="/integrations/successfactors">SAP SuccessFactors ↗</a>

Import user records through the OData v2 User entity, including inactive users, to inform your identity inventory.

- Read active and inactive users
- Use OAuth or API-user credentials
- Map source fields to your identity model

<div class="integration-detail">

<b>
Connection requirements
</b>

An API user with complete roster permissions. This connector covers SuccessFactors user import, not the wider SAP application portfolio.

</div>

<span class="capability-label">
Read-only HR import
</span>

</article>

</div>

</section>

{% connectorCatalog %}

<section class="integration-journey">

<div class="section-heading">

<div>

<p class="eyebrow">A CONNECTED PROCESS</p>

## From a worker record<br>to an accountable decision.

</div>

Joining systems is the starting point. Connect their data to policy, human review and evidence of what actually happened.

</div>

<ol class="integration-steps">

<li>

<span>
01
</span>

### Import

Read HR records and application inventory through configured connections.

</li>

<li>

<span>
02
</span>

### Correlate

Link accounts to governed identities using matching rules or manual review.

</li>

<li>

<span>
03
</span>

### Decide

Evaluate configured roles and lifecycle policies; route requests for approval.

</li>

<li>

<span>
04
</span>

### Deliver & verify

Run supported provisioning or manual fulfillment, then follow outcomes and observations.

</li>

</ol>

<p class="note">Conceptual workflow. HR import, identity refresh, approval and provisioning are separate operations; each requires its own configuration.</p>

</section>

<section class="split integration-evidence">

<div>

<p class="eyebrow">ACTUAL PRODUCT · EXAMPLE WORKSPACE</p>

## A dedicated setup<br>for each connection.

Choose the application type, review its supported scope and configure the endpoint and credentials. Account schemas, operations, correlation and import policy each have a focused place.

<a class="textlink" href="/updates#enterprise-connectors">
Explore the latest connector additions →
</a>

</div>

{{ screenshot("enterprise-connectors", "Salesforce connection settings", "Example endpoint and credentials in the John Doe workspace. No live provider connection is shown.") }}

</section>

<section class="integration-extension">

<div>

<p class="eyebrow">FOR THE REST OF YOUR LANDSCAPE</p>

## A path for custom<br>and legacy systems.

Use standards, structured files or configurable API connections when a dedicated connector does not fit.

</div>

<div class="extension-options">

<article>

### SCIM

Connect supported user and group operations through a standards-based endpoint.

</article>

<article>

### Web services

Configure API requests, mappings and supported operations for a tailored integration.

</article>

<article>

### CSV

Import structured files, map fields and correlate accounts when an API is unavailable.

</article>

</div>

</section>

<section class="split">

<div>

<p class="eyebrow">CREDENTIALS WITH CONTROL</p>

<span class="integration-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5"/><path d="m12 12 9 9m-5-5 3-3m-1 5 3-3"/></svg>
</span>

## Connect applications.<br>Keep secrets in your vault.

Link deployment-approved Azure Key Vault, AWS Secrets Manager and Google Secret Manager providers. Select secret aliases in application editors without exposing their values.

<a class="textlink" href="/security">
Explore security & control →
</a>

</div>

<div>

{{ screenshot("credential-providers-detail", "Linked Azure and AWS credential providers") }}

</div>

</section>

<section class="integration-attribution">

Product names identify compatible systems. No partnership or endorsement is implied. WORKDAY® is a trademark of Workday, Inc., registered in the United States and elsewhere. SAP and SAP SuccessFactors are trademarks or registered trademarks of SAP SE or its affiliates. Microsoft and Microsoft Entra are trademarks of the Microsoft group of companies. All other trademarks are the property of their respective owners.

</section>

<section class="buyer-detail"><p class="eyebrow">PLAN YOUR INTEGRATION SCOPE</p>

## Choose the operation, not just the application name.

<div class="table-scroll"><table class="buyer-table"><thead><tr><th>Need</th><th>What to confirm</th></tr></thead><tbody><tr><td>Authoritative source</td><td>Record completeness, stable identifiers, required attributes and missing-record policy.</td></tr><tr><td>Access inventory</td><td>Account and entitlement types, memberships, API permissions and correlation rules.</td></tr><tr><td>Provisioning</td><td>Supported write actions, account types, mappings, required target attributes and verification.</td></tr><tr><td>Custom or legacy system</td><td>Available SCIM or web-service endpoints, file imports and which work needs manual fulfillment.</td></tr></tbody></table></div>
<p>For example, SAP SuccessFactors provides the documented HR source import. It does not imply SAP ERP or S/4HANA role provisioning. Each guide describes its own supported scope.</p><a class="textlink" href="/implementation">Plan a pilot with your application owners →</a></section>
