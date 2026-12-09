---
title: "Implementation guide"
description: "Plan a controlled identity governance pilot, from source data and correlation to verified provisioning and ongoing operation."
permalink: "implementation.html"
route: "/implementation"
cta: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero"><p class="eyebrow">IMPLEMENTATION</p>

# Start with a clear scope.<br>Expand with evidence.

<p class="lede">Choose a source, a small set of applications and one governance outcome. Validate the full process with your owners before extending automation.</p></section>
<section class="solution-story pilot-story">
<div><p class="eyebrow">Example pilot / Workforce source</p>
<h2>Can the team match one hire to the right account?</h2>
<p>Start with a small HR export and a test directory. Use a stable employee ID to match a new hire, then check that their department comes from the intended source.</p>
<p>Try a second record with a missing ID. Agree who investigates an unmatched account before switching on writes.</p></div>
{{ screenshot("identity-configuration-detail", "Employee ID and department mappings", "Attribute sources and targets in a synthetic workspace") }}
</section>
<section><h2>Run the pilot with your owners.</h2>
<ol class="journey"><li><div><h3>Define the pilot and its owners.</h3><p>Choose a lifecycle, request or certification scenario. Agree the people, applications, access items and acceptance evidence. Identify source owners, application owners, reviewers and deployment operators.</p><span class="journey-evidence">Output: agreed scope and success criteria</span></div></li><li><div><h3>Prepare source and target access.</h3><p>Check each connector’s supported operations. Arrange test endpoints, required provider permissions and credentials or approved secret references. Confirm source completeness and stable identifiers.</p><span class="journey-evidence">Output: connection prerequisites and source ownership</span></div></li><li><div><h3>Establish trustworthy inventory.</h3><p>Import accounts and entitlements. Validate schemas and identity mappings, review correlation and resolve unexpected gaps. Confirm what a missing source record means before enabling automated consequences.</p><span class="journey-evidence">Output: reviewed inventory and correlation exceptions</span></div></li><li><div><h3>Configure and exercise governance.</h3><p>Set up roles, request workflows, reviewers and conflict policies for the pilot. Use the web interface or a compatible AI assistant. Check permissions and decisions with the intended user roles.</p><span class="journey-evidence">Output: repeatable governance scenario</span></div></li><li><div><h3>Enable supported writes deliberately.</h3><p>Validate account types and mappings, then enable provisioning policies for the pilot. Test a grant and removal, manual fulfillment, failed operations and target verification.</p><span class="journey-evidence">Output: execution and verification evidence</span></div></li><li><div><h3>Agree ongoing operation.</h3><p>Assign responsibility for scheduled imports and evaluations, failed jobs, unresolved accounts and review campaigns. Agree deployment monitoring, backups, recovery, support arrangements and change control before production use.</p><span class="journey-evidence">Output: operating responsibilities and expansion criteria</span></div></li></ol></section>
<section class="tinted"><h2>Who brings what?</h2><div class="table-scroll"><table class="buyer-table"><thead><tr><th>Owner</th><th>Responsibilities to agree</th></tr></thead><tbody><tr><td>Identity team</td><td>Mappings, correlation, role rules, workflows and governance scope.</td></tr><tr><td>HR and application owners</td><td>Source quality, API access, test environments, entitlement meaning and target validation.</td></tr><tr><td>Security and audit stakeholders</td><td>Policy requirements, review responsibilities and required evidence.</td></tr><tr><td>Deployment operator</td><td>Hosting, network access, worker and isolated runtime operation, monitoring, backups and recovery.</td></tr><tr><td>Your Identitybox contact</td><td>Confirm the requested implementation assistance, commercial scope and support arrangements.</td></tr></tbody></table></div></section>
<section class="buyer-detail"><h2>Fit the rollout to your environment.</h2><p>The application uses an API, web interface, PostgreSQL-backed workers and a separate isolated runtime for customer JavaScript. Connectivity to sources and targets must be planned for your deployment. Hosting and operational responsibilities should be agreed during evaluation; this guide is not a managed-service or availability commitment.</p><div class="actions"><a class="textlink" href="/architecture">Explore the architecture →</a><a class="textlink" href="/contact?intent=implementation">Discuss implementation →</a></div></section>
