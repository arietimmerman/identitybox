---
title: "Access requests"
description: "Give people a way to request access, and give approvers the context to make informed decisions. Connect the request to its fulfillment without losing the distinction."
permalink: "access-requests.html"
route: "/features/access-requests"
cta: true
aiBridge: true
---

{% from "components/workflow.njk" import workflow %}

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">PLATFORM / ACCESS REQUESTS</p>

# The right access starts with a clear decision.

<p class="lede">Give people a way to request access, and give approvers the context to make informed decisions. Connect the request to its fulfillment without losing the distinction.</p>

</section>

<section class="feature-evidence">

<div class="evidence-caption">

## Requests with business context

Bring request status and decision history into the same workspace. Employees focus on their requests while administrators configure eligibility and approval workflows.

</div>

{{ screenshot("access-request-admin-detail", "Access request configuration") }}

</section>

<section class="tinted">

<p class="eyebrow">WHAT YOUR TEAM CAN DO</p>

<div class="three-columns">

<article>

<span class="card-index">
01
</span>

### Guide the request

Present an access catalog shaped by eligibility and configured requester policies.

</article>

<article>

<span class="card-index">
02
</span>

### Involve the right people

Route decisions through configured approval steps, including managers, owners and workgroups.

</article>

<article>

<span class="card-index">
03
</span>

### Keep the outcome visible

Follow approvals into automated provisioning or manual fulfillment. Approval alone is not proof that access exists.

</article>

</div>

</section>

<section>

<p class="eyebrow">HOW IT FITS TOGETHER</p>

## A workflow you can follow.

{{ workflow([
  ["Request", "An eligible access choice"],
  ["Decide", "Policy and human approval"],
  ["Fulfill", "Connector or manual task"],
  ["Verify", "Observe the target result"]
], "The governance workflow") }}


</section>

<section class="related">

## Keep exploring

<div class="related-links">

<a href="/features/identity-inventory">
Identity inventory ↗
</a>

<a href="/features/access-reviews">
Access reviews ↗
</a>

<a href="/features/roles-and-lifecycle">
Roles & lifecycle ↗
</a>

</div>

</section>

<section class="solution-story ">

<div>

<p class="eyebrow">FROM CATALOG TO CONTROL</p>

## Make access easier to request and easier to govern.

A request begins with an eligible catalog choice and a person who needs access. Configured policy controls who may request it and which approval steps are required.

Administrators can follow the decision and its fulfillment. Where connector automation is unavailable, assigned manual work keeps the delivery process visible.

</div>

{{ screenshot("roles-detail", "Roles that organize requestable business access") }}

</section>

<section>

{% include "components/evidence-model.njk" %}

</section>
