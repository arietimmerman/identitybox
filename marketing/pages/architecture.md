---
title: "Solution architecture"
description: "How Limosa Identitybox connects inventory, governance decisions, durable execution and tenant-scoped evidence."
permalink: "architecture.html"
route: "/architecture"
cta: true
aiBridge: true
---

{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero">

<p class="eyebrow">SOLUTION ARCHITECTURE</p>

# Connected systems.<br>Explicit boundaries.<br>Traceable outcomes.

<p class="lede">See how AI assistants and the web workspace use the same governed operations to connect inventory, decisions and durable execution.</p>

</section>

<section>

{% include "components/ai-architecture.njk" %}

</section>

<section>

{% include "components/system-architecture.njk" %}

</section>

<section class="tinted">

<div class="section-heading">

<div>

<p class="eyebrow">A MODEL THAT PRESERVES CONTEXT</p>

## Know what every status<br>actually means.

</div>

Identity governance spans several systems and several kinds of truth. Limosa Identitybox keeps those records connected while preserving what each one establishes.

</div>

{% include "components/evidence-model.njk" %}

</section>

<section class="architecture-explainer">

<div>

<p class="eyebrow">BUILT FOR OPERATIONAL WORK</p>

## Let people decide.<br>Let durable jobs execute.

Aggregation imports accounts and entitlements. Identity refresh evaluates identity data and configured policy effects. Provisioning attempts changes in target systems. Each has its own trigger, progress and history.

Background processing keeps bulk operations outside page requests. Operators can monitor work in Tasks and investigate individual execution outcomes when an application is unavailable or a change needs manual completion.

Custom JavaScript runs in the separate transform runtime with execution limits. Connector access uses configured credentials and approved secret references.

<a class="textlink" href="/security">
Explore security boundaries →
</a>

</div>

{% include "components/runtime-diagram.njk" %}

</section>

<section class="solution-story ">

<div>

<p class="eyebrow">FROM THE MODEL TO THE WORKSPACE</p>

## Operational visibility in context.

The administration dashboard brings together current inventory and governance activity. It gives administrators a starting point for investigation, while task and object histories retain the underlying detail.

Example dashboards contain seeded activity. Your own deployment’s records and metric collection determine the values you see.

</div>

{{ screenshot("dashboard-detail", "Administration dashboard") }}

</section>

<section class="tinted">

## Plan an implementation around your environment.

<div class="three-columns">

<article>

### Start with sources

Identify authoritative attributes, account schemas and matching rules. Decide how ambiguous or unmatched accounts will be resolved.

</article>

<article>

### Define responsibility

Establish role ownership, requester eligibility, approval paths and review responsibility before enabling governance workflows.

</article>

<article>

### Validate execution

Test supported connector operations, credential access, transforms and manual fulfillment. Confirm the target result before expanding scope.

</article>

</div>

</section>

{% include "components/open-source.njk" %}
