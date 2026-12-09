---
title: "Identity inventory"
description: "Bring people, application accounts and entitlements into a connected inventory. Resolve unmatched accounts and explore access with the context your team needs."
permalink: "identity-inventory.html"
route: "/features/identity-inventory"
cta: true
aiBridge: true
---

{% from "components/workflow.njk" import workflow %}

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">PLATFORM / IDENTITY INVENTORY</p>

# Know the person behind every account.

<p class="lede">Bring people, application accounts and entitlements into a connected inventory. Resolve unmatched accounts and explore access with the context your team needs.</p>

</section>

<section class="feature-evidence">

<div class="evidence-caption">

## A connected identity directory

Correlate application accounts to identities, preserve multiple accounts per person and keep unmatched records visible for manual resolution.

</div>

{{ screenshot("identities-detail", "Identity directory with type and status filters") }}

</section>

<section class="tinted">

<p class="eyebrow">WHAT YOUR TEAM CAN DO</p>

<div class="three-columns">

<article>

<span class="card-index">
01
</span>

### Connect accounts

Use ordered matching rules and manual correlation to link accounts to the right identities.

</article>

<article>

<span class="card-index">
02
</span>

### Model your organization

Configure identity types and attributes. Keep human reporting lines separate from accountable ownership of workloads and devices.

</article>

<article>

<span class="card-index">
03
</span>

### Keep details consistent

Choose attribute sources and target mappings, with transforms and identity-based previews.

</article>

</div>

</section>

<section>

<p class="eyebrow">HOW IT FITS TOGETHER</p>

## A workflow you can follow.

{{ workflow([
  ["Sources", "HR and connected applications"],
  ["Inventory", "Accounts and entitlements"],
  ["Correlation", "Rules and manual resolution"],
  ["Identity", "A connected access picture"]
], "The governance workflow") }}


</section>

<section class="related">

## Keep exploring

<div class="related-links">

<a href="/features/access-requests">
Access requests ↗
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

<p class="eyebrow">ATTRIBUTE GOVERNANCE</p>

## Make identity data useful across systems.

Choose where each identity attribute comes from and where changes should be sent. Source and target configuration make data ownership visible, while transforms help align values to target requirements.

Preview mappings with a selected identity. Keep identity refresh separate from application aggregation so operators know whether a job is updating the identity model or importing new target observations.

</div>

{{ screenshot("identity-configuration-detail", "Identity attributes, sources and targets") }}

</section>

<section class="tinted">

## Handle the exceptions that real inventories contain.

<div class="three-columns">

<article>

### Multiple accounts

A person can have several accounts in an application. Preserve those account relationships instead of assuming one account represents all access.

</article>

<article>

### Unmatched records

Uncorrelated accounts stay available for investigation and manual resolution. A missing identity link does not make the account disappear.

</article>

<article>

### Non-human subjects

Model workloads and devices with an accountable person or workgroup. Keep their ownership separate from a person’s manager relationship.

</article>

</div>

</section>
