---
title: "Provisioning & fulfillment"
description: "Track automated provisioning, manual fulfillment and target verification independently from approvals."
permalink: "provisioning.html"
route: "/features/provisioning"
cta: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero"><p class="eyebrow">PLATFORM / PROVISIONING & FULFILLMENT</p>

# Turn intended access<br>into a verified outcome.

<p class="lede">Execute supported account and membership changes through configured connectors. Route work to manual fulfillment where needed, and retain evidence of the result.</p></section>
<section class="worked-example">
<div><p class="eyebrow">Example / Finance analyst role</p>
<h2>One approval. Two applications to check.</h2>
<p>Maya needs a reporting group and a ledger account. Her role is approved. The directory connector can grant the group, while the ledger owner has a manual task.</p>
<p>The directory already reports her membership. The ledger task is still open, so her team can see exactly which part of the request needs attention.</p></div>
<figure class="example-sheet delivery-sheet">
<figcaption>Finance analyst <small>Example fulfillment record for Maya Chen</small></figcaption>
<dl><div><dt>Directory group</dt><dd>Connector grant <strong>Membership verified</strong></dd></div>
<div><dt>Ledger account</dt><dd>Manual fulfillment <strong>Awaiting owner action</strong></dd></div></dl>
</figure>
</section>
<section><h2>How a grant reaches the application.</h2>
{{ workflow([["Intent", "Required access and account type"], ["Plan", "Resolve policies, mappings and accounts"], ["Execute", "Connector operation or manual task"], ["Verify", "Read-back or subsequent observations"]], "Provisioning and fulfillment architecture") }}</section>
<section class="tinted"><div class="three-columns"><article><h2>Configure per application.</h2><p>Define account-type policies, required attributes and mappings for supported create, update, enable, disable and delete actions. Enable policies deliberately after validation.</p></article><article><h2>Handle exceptions.</h2><p>Follow operation histories, retries and manual tasks. Multiple accounts can require explicit selection; an unconfigured or disabled account-type policy follows manual fulfillment.</p></article><article><h2>Keep the evidence.</h2><p>Distinguish work awaiting verification from verified outcomes. Removing one assignment preserves access that is still required through another assignment path.</p></article></div></section>
<section class="buyer-detail">
<div class="scope-callout"><h3>Connector support is specific.</h3><p>Inventory import does not imply write support. Workday and SAP SuccessFactors source imports do not provision changes back to those sources. Check each connector guide and validate target permissions and mappings.</p></div><div class="actions"><a class="textlink" href="/integrations">Check supported operations →</a><a class="textlink" href="/workflows#request">Follow a request to fulfillment →</a></div></section>
