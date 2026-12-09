---
title: "Segregation of duties"
description: "Check conflicting roles and entitlements in access requests and evaluate existing intended and observed access."
permalink: "segregation-of-duties.html"
route: "/features/segregation-of-duties"
cta: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero"><p class="eyebrow">PLATFORM / SEGREGATION OF DUTIES</p>

# Keep conflicting access<br>in view—and out of requests.

<p class="lede">Define incompatible sets of roles and entitlements. Check proposed access before submission and at final approval, then evaluate existing access with scheduled scans.</p></section>
<section><p class="eyebrow">ILLUSTRATIVE POLICY</p><h2>Creating a supplier.<br>Approving its payment.</h2><div class="conflict-diagram" role="group" aria-label="Illustrative conflicting access policy"><article><span class="card-index">GROUP A</span><h3>Create suppliers</h3><p>A role or entitlement that permits supplier creation.</p></article><div class="conflict-rule"><strong>Any A + any B</strong><span>Conflicting combination</span></div><article><span class="card-index">GROUP B</span><h3>Approve payments</h3><p>A role or entitlement that permits payment approval.</p></article></div><p class="note">Conceptual example, not a supplied ERP ruleset or evidence of SAP transaction-level analysis. Configure policies against the roles and entitlements in your own catalog.</p></section>
<section class="tinted"><div class="three-columns"><article><h2>Before a request.</h2><p>Evaluate the complete grant request with active assignments, nested roles, observed entitlements and pending grants. Conflicting proposed access blocks submission.</p></article><article><h2>At final approval.</h2><p>Check again before creating assignments and queuing provisioning. A conflict leaves approval pending so it can be rejected or retried after remediation.</p></article><article><h2>Across existing access.</h2><p>Schedule evaluations of intended and observed access. Inspect findings and their evidence, remediate the cause and run another evaluation.</p></article></div></section>
<section class="buyer-detail"><h2>Understand the enforcement boundary.</h2><p>Request enforcement protects the access-request path. Manual assignments, role-rule changes and external application changes can still introduce conflicts; scheduled evaluations detect them. Policies do not automatically revoke access.</p><p>A disabled account can still retain entitlements. Evaluation keeps intended and observed access distinct rather than assuming a disabled account has no access.</p><a class="textlink" href="/features/access-requests">Explore governed access requests →</a></section>
