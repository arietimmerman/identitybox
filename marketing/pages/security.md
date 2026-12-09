---
title: "Security & control"
description: "Tenant boundaries, accountable access decisions and controlled credential references."
permalink: "security.html"
route: "/security"
cta: true
aiBridge: false
---

{% from "components/workflow.njk" import workflow %}

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">SECURITY & CONTROL</p>

# Governance needs<br>clear boundaries.

<p class="lede">Make responsibility visible and keep decisions traceable. Limosa Identitybox separates platform permissions, governed business access and application outcomes.</p>

</section>

<section>

<div class="three-columns">

<article>

<span class="card-index">
01 / ISOLATION
</span>

### Tenant-scoped data

Tenant context and PostgreSQL row-level security enforce organization boundaries. Authorization checks happen on the server, alongside audit attribution.

</article>

<article>

<span class="card-index">
02 / AUTHORITY
</span>

### Explicit platform permissions

Login users and internal permissions are separate from governed identities and business roles. Business-role membership alone does not grant administration rights.

</article>

<article>

<span class="card-index">
03 / ACCOUNTABILITY
</span>

### Evidence at each stage

Keep policy intent, approval decisions, connector attempts and target observations distinct. Review what changed with object histories and audit records.

</article>

</div>

</section>

<section class="tinted feature-evidence">

<div>

<p class="eyebrow">EXTERNAL CREDENTIAL PROVIDERS</p>

## Secret aliases in the editor.<br>Secret values in the vault.

<p class="note">The providers pictured are synthetic examples. Deployment operators approve available providers and secret aliases; Limosa Identitybox reads configured secrets during execution.</p>

</div>

{{ screenshot("credential-providers-detail", "Linked Azure and AWS credential providers") }}

</section>

<section>

<p class="eyebrow">A CLEAR CREDENTIAL BOUNDARY</p>

{{ workflow([
  ["Operator", "Approve provider and aliases"],
  ["Administrator", "Link and select references"],
  ["Runtime", "Resolve the configured secret"],
  ["Application", "Execute the supported operation"]
], "The governance workflow") }}


<p class="note">Customer JavaScript transforms execute in the separate isolated runtime with execution limits. Security configuration and live integrations require validation in your deployment.</p>

</section>

<section class="tinted" id="assistant-data"><p class="eyebrow">AI & DATA HANDLING</p>

## You choose which assistant receives your data.

Your organization chooses the assistant provider, account settings and resources it connects. Identitybox supplies the workspace data returned by authorized tool calls. Your assistant uses its separate connections when you ask it to consult a policy document or project ticket.

<div class="three-columns"><article><h3>Authorize a connection.</h3><p>MCP sign-in and consent connect a client to a workspace. Calls run within the consenting user’s current permissions. Connecting an assistant does not create administrator authority.</p></article><article><h3>Understand the data flow.</h3><p>Tool results are returned to the connected assistant and may include identity data, access records or configuration within your authorized scope. The assistant provider’s processing and retention terms apply to data shared with that service.</p></article><article><h3>Control the actions.</h3><p>MCP uses the same registered management operations and authorization as the web interface. Configured request and approval rules apply to those operations. Administrative writes are not automatically routed through a separate approval workflow.</p></article></div>
<p>Choose an assistant and organization settings appropriate for your information. Use the web interface where you do not want an external assistant involved. Review and disconnect authorized client connections when they are no longer needed.</p>
<a class="textlink" href="/ai#your-assistant">Explore the bring-your-own-assistant model →</a></section>
<section><p class="eyebrow">DEPLOYMENT RESPONSIBILITIES</p>

## Technical controls and operating practices belong together.

<div class="table-scroll"><table class="buyer-table"><thead><tr><th>Area</th><th>What to assess</th></tr></thead><tbody><tr><td>Hosting & network</td><td>Agree hosting location, access to source and target systems, TLS and administrative access for the selected deployment.</td></tr><tr><td>Data protection</td><td>Agree retention, export, deletion and backup handling for identity data, audit records and operational logs.</td></tr><tr><td>Continuity</td><td>Confirm monitoring, incident ownership, backup verification and recovery procedures with the deployment operator.</td></tr><tr><td>Credentials</td><td>Approve providers and secret references; set target permissions and rotation procedures with application owners.</td></tr><tr><td>AI services</td><td>Review the chosen client provider, data-processing terms and authorized users before connecting production data.</td></tr></tbody></table></div>
<p class="note">Implementation controls do not establish a certification, tested recovery objective or availability commitment. Confirm deployment-specific evidence and contractual commitments during evaluation.</p></section>
<section class="buyer-detail"><p class="eyebrow">SECURITY & PROCUREMENT REVIEW</p>

## Bring your requirements into the conversation.

Request the security, privacy and contractual information your organization needs. Specify requirements for data location, subprocessors, processing terms, assessment evidence and support. Availability and scope of documents will be confirmed; this website does not claim an ISO or SOC certification.

<div class="actions"><a class="button" href="/contact?intent=security">Discuss security requirements →</a><a class="textlink" href="/implementation">Review implementation responsibilities →</a></div></section>

<section>

## Review the code. Report security concerns privately.

Identitybox is open source. Your security team can [inspect the implementation on GitHub]({{ site.repositoryUrl }}) as part of its assessment, including tenant boundaries and permission checks.

Report ordinary bugs through [GitHub Issues]({{ site.issuesUrl }}). For suspected vulnerabilities, follow our [security policy]({{ site.securityPolicyUrl }}) to arrange private reporting. Keep exploit details and customer data out of public issues.

</section>
