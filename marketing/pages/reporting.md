---
title: "Reporting & audit evidence"
description: "Search, save and export governance reports, and connect access decisions to execution history and observations."
permalink: "reporting.html"
route: "/features/reporting"
cta: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero"><p class="eyebrow">PLATFORM / REPORTING & AUDIT EVIDENCE</p>

# Explain who has access.<br>Show how it got there.

<p class="lede">Query identities, accounts, entitlements, roles and request decisions. Save repeatable reports and investigate the histories behind a change.</p></section>
<section class="worked-example">
<div><p class="eyebrow">Worked report / Account inventory</p>
<h2>Which finance accounts still need an owner?</h2>
<p>Filter accounts to the finance ledger and select uncorrelated records. An enabled account deserves a closer look. A disabled account may still hold entitlements worth reviewing.</p>
<p>Save the filters to repeat the search. Export the results when you need to retain what you found on a particular day.</p></div>
<figure class="example-sheet">
<figcaption>Example report <small>Finance ledger · Uncorrelated accounts</small></figcaption>
<table><thead><tr><th scope="col">Account</th><th scope="col">Status</th><th scope="col">Linked person</th></tr></thead><tbody>
<tr><th scope="row">ledger-temp</th><td>Enabled</td><td>Uncorrelated</td></tr>
<tr><th scope="row">archive-ops</th><td>Disabled</td><td>Uncorrelated</td></tr>
</tbody></table></figure>
</section>
<section>
<div class="three-columns"><article><h2>Ask a focused question.</h2><p>Start with a dataset or template. Add filters, choose columns and summarize results in the visual report editor.</p></article><article><h2>Repeat and share.</h2><p>Save report definitions and export CSV results. Server-side search and pagination keep investigation focused on the records you need.</p></article><article><h2>Follow the context.</h2><p>Inspect request decisions and object history. Follow linked fulfillment evidence to distinguish authorization from execution and observed access.</p></article></div></section>
<section class="tinted"><p class="eyebrow">QUESTIONS FOR YOUR EVALUATION</p><div class="report-questions"><article><span>01</span><h3>Which accounts are not linked to a person?</h3><p>Filter the account inventory by correlation and application to find records that need investigation.</p></article><article><span>02</span><h3>Who requested and approved this access?</h3><p>Explore request recipients, requested items, decisions, comments and workflow progress.</p></article><article><span>03</span><h3>Was the approved change carried out?</h3><p>Inspect fulfillment operations and verification separately from the approval outcome.</p></article></div></section>
<section class="buyer-detail"><h2>Build evidence around your controls.</h2><p>Agree report scope, time period and responsible owners before an audit. Saved report definitions rerun against current data; they are not immutable historical snapshots. Retain exports and supporting records according to your organization’s evidence policy.</p><p>Reporting supports your control assessments. It does not certify regulatory compliance or replace an auditor’s judgment.</p><div class="actions"><a class="textlink" href="/workflows#review">Follow a review through remediation →</a><a class="textlink" href="/ai">Investigate through your AI assistant →</a></div></section>
