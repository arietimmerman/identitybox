---
title: "Access reviews"
description: "Review access with a captured scope, clear responsibilities and the context to keep or revoke it. Follow removal decisions through remediation."
permalink: "access-reviews.html"
route: "/features/access-reviews"
cta: true
aiBridge: true
---

{% from "components/workflow.njk" import workflow %}

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">PLATFORM / ACCESS REVIEWS</p>

# Make every review a meaningful decision.

<p class="lede">Review access with a captured scope, clear responsibilities and the context to keep or revoke it. Follow removal decisions through remediation.</p>

</section>

<section class="solution-story">

<div>

<p class="eyebrow">CAMPAIGN PREPARATION</p>

## Define scope before asking for a decision.

Choose the assignments, people and applications to review, assign reviewers and set a deadline. Draft campaigns let administrators prepare the scope before launch captures the review records.

Campaigns launch manually. Reviewers see existing assignment context; keep and revoke decisions are recorded separately from downstream access removal.

</div>

{{ screenshot("certification-campaigns-detail", "Active, draft and completed campaigns") }}

</section>

<section class="tinted">

<p class="eyebrow">WHAT YOUR TEAM CAN DO</p>

<div class="three-columns">

<article>

<span class="card-index">
01
</span>

### Give reviewers context

Show the person, assignment and affected access so reviewers understand the impact of their decision.

</article>

<article>

<span class="card-index">
02
</span>

### Keep decisions deliberate

Record keep or revoke decisions. Revocation includes confirmation of the affected person and access.

</article>

<article>

<span class="card-index">
03
</span>

### Follow remediation

Retain the review decision alongside removal and fulfillment evidence. Launch campaigns manually when your organization is ready.

</article>

</div>

</section>

<section>

<p class="eyebrow">HOW IT FITS TOGETHER</p>

## A workflow you can follow.

{{ workflow([
  ["Scope", "People, roles and entitlements"],
  ["Launch", "Capture and assign reviews"],
  ["Review", "Keep or revoke with context"],
  ["Remediate", "Track removal and fulfillment"]
], "The governance workflow") }}

</section>

<section class="related">

## Keep exploring

<div class="related-links">

<a href="/features/identity-inventory">
Identity inventory ↗
</a>

<a href="/features/access-requests">
Access requests ↗
</a>

<a href="/features/roles-and-lifecycle">
Roles & lifecycle ↗
</a>

</div>

</section>

<section>

{% include "components/evidence-model.njk" %}

</section>
