---
title: "Joiner\u2013Mover\u2013Leaver"
description: "Connect workforce changes to identity mappings, role evaluation and configured account lifecycle policies."
permalink: "joiner-mover-leaver.html"
route: "/features/joiner-mover-leaver"
cta: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero"><p class="eyebrow">PLATFORM / IDENTITY LIFECYCLE</p>

# Access that follows<br>changing responsibilities.

<p class="lede">Bring authoritative workforce records into governance. Configure the mappings, roles and account policies that connect joining, moving and leaving to application access.</p></section>
<section>{{ workflow([["Source", "Import authoritative worker records"], ["Identity", "Map attributes and correlate accounts"], ["Policy", "Evaluate roles and lifecycle changes"], ["Outcome", "Execute supported actions and verify"]], "Configured workforce lifecycle") }}<p class="note">Conceptual workflow. Import, identity refresh and provisioning are separately configured operations.</p></section>
<section class="tinted"><div class="three-columns"><article><p class="eyebrow">JOIN</p><h2>Establish the person.</h2><p>Choose stable identifiers, map source attributes and correlate application accounts. Evaluate configured role rules; intended access determines which account types are needed.</p></article><article><p class="eyebrow">MOVE</p><h2>Re-evaluate access.</h2><p>Refresh attributes and rule-based assignments as responsibilities change. Track each access source: an independent assignment can still justify access after another is removed.</p></article><article><p class="eyebrow">LEAVE</p><h2>Apply the exit policy.</h2><p>Configure account enable, disable or delete actions for lifecycle transitions. Follow execution separately from the source status and verify the target result.</p></article></div></section>
<section class="feature-evidence">

<div class="evidence-caption"><h2>Start with reliable source data.</h2><p>Confirm mappings and correlation before activating lifecycle policies. Missing source records need an explicit policy; an incomplete import must not silently become your leaver process.</p></div>

{{ screenshot("identity-configuration-detail", "Identity attributes, sources and targets") }}

</section>
<section class="buyer-detail"><h2>What to establish in your pilot</h2>

- Which system owns each identity attribute and lifecycle status.
- How accounts are matched, including exceptions and multiple account types.
- Which roles are rule-based and which assignments require a separate decision.
- Which target actions are supported and how failed or manual operations are handled.

<a class="textlink" href="/workflows#lifecycle">Walk through John Doe’s lifecycle →</a></section>
