---
title: "Identity governance platform"
description: "Identity inventory, access requests, reviews and lifecycle governance in one workspace."
permalink: "platform.html"
route: "/platform"
cta: true
aiBridge: true
---

{% from "components/workflow.njk" import workflow %}

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">PLATFORM OVERVIEW</p>

# One platform.<br>A connected access lifecycle.

<p class="lede">Know what exists, decide what should change and track what actually happened. Work in the web workspace or connect the AI assistant your organization already uses. Both use your current Identitybox permissions.</p>

<a class="textlink" href="/ai#your-assistant">Why bring your own assistant? →</a>

</section>

<section>

<p class="eyebrow">FROM INVENTORY TO EVIDENCE</p>

## Every step has a purpose.

{{ workflow([
  ["Understand", "Collect accounts and entitlements"],
  ["Decide", "Policies, requests and approvals"],
  ["Execute", "Provisioning and manual fulfillment"],
  ["Review", "Certification and remediation"]
], "The governance workflow") }}


<p class="note">An approval records a decision. Provisioning records execution. Observed access establishes what exists in the application.</p>

</section>

<section><p class="eyebrow">EXPLORE THE GOVERNANCE CAPABILITIES</p>

## The controls behind the workflow.

{% include "components/governance-capabilities.njk" %}
<a class="textlink" href="/workflows">See complete product walkthroughs →</a></section>

<section class="tinted">

<div class="feature-grid">

<a class="feature-card" href="/features/identity-inventory">

<span class="card-index">
01 / Identity inventory
</span>

### Know the person behind every account.

Bring people, application accounts and entitlements into a connected inventory. Resolve unmatched accounts and explore access with the context your team needs.

<span class="card-link">
Explore identity inventory
<span>
↗
</span>

</span>

</a>

<a class="feature-card" href="/features/access-requests">

<span class="card-index">
02 / Access requests
</span>

### The right access starts with a clear decision.

Give people a way to request access, and give approvers the context to make informed decisions. Connect the request to its fulfillment without losing the distinction.

<span class="card-link">
Explore access requests
<span>
↗
</span>

</span>

</a>

<a class="feature-card" href="/features/access-reviews">

<span class="card-index">
03 / Access reviews
</span>

### Make every review a meaningful decision.

Review access with a captured scope, clear responsibilities and the context to keep or revoke it. Follow removal decisions through remediation.

<span class="card-link">
Explore access reviews
<span>
↗
</span>

</span>

</a>

<a class="feature-card" href="/features/roles-and-lifecycle">

<span class="card-index">
04 / Roles & lifecycle
</span>

### Turn access policy into practical action.

Bundle access into meaningful roles and connect identity changes to configured lifecycle policies. Keep intended assignments separate from what applications actually report.

<span class="card-link">
Explore roles & lifecycle
<span>
↗
</span>

</span>

</a>

</div>

</section>

<section class="feature-evidence">

<div>

<p class="eyebrow">OPERATIONS IN CONTEXT</p>

## A working view of your governance.

See identity and account totals alongside governance progress in the administration dashboard.

</div>

{{ screenshot("dashboard", "Administration dashboard") }}

</section>

<section>

{% include "components/system-architecture.njk" %}

<a class="textlink" href="/architecture">
Read the architecture guide →
</a>

<a class="textlink" href="/environments">Explore tenant forks and version pinning →</a>

</section>

{% include "components/open-source.njk" %}
