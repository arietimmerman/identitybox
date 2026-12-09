---
title: "Roles & lifecycle"
description: "Bundle access into meaningful roles and connect identity changes to configured lifecycle policies. Keep intended assignments separate from what applications actually report."
permalink: "roles-and-lifecycle.html"
route: "/features/roles-and-lifecycle"
cta: true
aiBridge: true
---

{% from "components/workflow.njk" import workflow %}

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">PLATFORM / ROLES & LIFECYCLE</p>

# Turn access policy into practical action.

<p class="lede">Bundle access into meaningful roles and connect identity changes to configured lifecycle policies. Keep intended assignments separate from what applications actually report.</p>

</section>

<section class="feature-evidence">

<div class="evidence-caption">

## Access organized around your business

Combine application entitlements and nested roles into reusable access bundles. Use manual or rule-based assignments and retain the provenance of intended access.

</div>

{{ screenshot("roles-detail", "Role catalog and assignment counts") }}

</section>

<section class="tinted">

<p class="eyebrow">WHAT YOUR TEAM CAN DO</p>

<div class="three-columns">

<article>

<span class="card-index">
01
</span>

### Build reusable roles

Group entitlements and other roles so business access can be managed as a coherent bundle.

</article>

<article>

<span class="card-index">
02
</span>

### Respond to change

Use identity refresh and configured lifecycle policies to evaluate changes as people join, move or leave.

</article>

<article>

<span class="card-index">
03
</span>

### Follow execution

Track automated connector operations and manual tasks with operation histories and explicit results.

</article>

</div>

</section>

<section>

<p class="eyebrow">HOW IT FITS TOGETHER</p>

## A workflow you can follow.

{{ workflow([
  ["Identity change", "A new or updated record"],
  ["Policy", "Evaluate roles and lifecycle"],
  ["Execution", "Provision or assign a task"],
  ["Observation", "Reconcile actual access"]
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

<a href="/features/access-reviews">
Access reviews ↗
</a>

</div>

</section>

<section class="solution-story ">

<div>

<p class="eyebrow">DATA DRIVES POLICY</p>

## Connect identity changes to configured access rules.

Role evaluation uses identity information to establish intended assignments. Lifecycle policies determine configured account and access operations as identities change.

A role assignment does not establish the target application’s current membership. Use provisioning histories and subsequent inventory observations to understand the outcome.

</div>

{{ screenshot("identity-configuration-detail", "Identity attributes used by policies") }}

</section>

<section>

{% include "components/runtime-diagram.njk" %}

</section>
