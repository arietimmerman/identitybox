---
title: "MCP Apps in Limosa Identitybox"
description: "See how Identitybox brings access reviews, approvals, dashboards and reports into chat through MCP Apps, with decisions tied to your workspace permissions."
permalink: "mcp-apps.html"
route: "/mcp-apps"
---
{% from "components/chat-window.njk" import chatWindow, question, reply %}

<section class="chat-story chat-opening">
<div>
<p class="eyebrow">MCP APPS</p>
<h1>Review access inside your chat.</h1>
<p class="lede">The chat belongs to the assistant you chose. MCP Apps extend the Model Context Protocol so Identitybox can display a review card inside that chat. Your assistant handles the conversation. Identitybox supplies the evidence and records the decision you confirm.</p>
<p>In this fictional example, John Doe is reviewing finance access. He can see exactly whose access he is deciding on before he chooses Keep or Revoke.</p>
<a class="button" href="/ai#connect-assistant">Connect your assistant →</a>
<p><a class="textlink" href="/ai#your-assistant">Why bring your own assistant? →</a></p>
</div>
{% call chatWindow("Quarterly finance review", "Illustrated MCP App") %}
{{ question("Show me the finance access reviews assigned to me.") }}
{{ reply("Here’s Maya’s Ledger Reader review. Open the item to inspect the access captured for this campaign.") }}
<div class="chat-app">
<div class="chat-app-brand"><img src="/brand/favicon-32.png" alt="" width="20" height="20"> Limosa Identitybox</div>
<h3>Access reviews</h3>
<strong>Maya Chen · Ledger Reader</strong>
<p>Quarterly finance review · Due 31 October</p>
<blockquote>Entitlement under review · Ledger Reader in Finance Ledger</blockquote>
<div class="chat-choices"><span>Keep</span><span>Revoke</span></div>
</div>
{% endcall %}
</section>

<section>
<p class="eyebrow">FROM QUESTION TO DECISION</p>
<h2>What happens when John selects Revoke?</h2>
<div class="three-columns">
<article><h3>Inspect the evidence</h3><p>John’s question opens his assigned queue. Identitybox supplies the campaign snapshot so he can check the person and entitlement the review covers. Searching, paging and opening an item leave the decision pending.</p></article>
<article><h3>Confirm the decision</h3><p>Selecting Revoke opens a confirmation showing the review item. John can add a reason or cancel. When he confirms, Identitybox checks his eligibility and the version he reviewed before recording his decision.</p></article>
<article><h3>Follow the removal</h3><p>A recorded revocation can start remediation. To find out whether Maya has actually lost access, John can follow up on fulfillment and check what the application reported after the change.</p></article>
</div>
</section>

<section class="tinted">
<p class="eyebrow">OTHER VIEWS IN CHAT</p>
<h2>Which Identitybox view fits the question?</h2>
<div class="feature-grid">
<article class="feature-card"><h3>“Who needs my approval?”</h3><p>Search pending requests assigned to you. Expand one to see who asked, who would receive access and the justification. Choose Approve or Deny, then confirm with an optional comment.</p></article>
<article class="feature-card"><h3>“Show me this month’s account activity.”</h3><p>Administrators can switch between 7 and 30 days of activity. The dashboard also displays current inventory, items needing attention and the latest collected governance snapshot.</p></article>
<article class="feature-card"><h3>“Open our unlinked accounts report.”</h3><p>Run a saved report you have permission to read. Its named columns and paged rows appear in chat, so you can inspect the underlying accounts alongside the assistant’s explanation.</p></article>
<article class="feature-card"><h3>“List inactive identities by name and status.”</h3><p>For a one-off question, the assistant can select fields and a filter from Identitybox’s reporting catalog. Explore the results in a paged table without creating a saved report.</p></article>
</div>
<a class="textlink" href="/chat-examples">Explore eight illustrated conversations →</a>
</section>

<section class="chat-story">
<div><p class="eyebrow">HOW THE CONNECTION WORKS</p><h2>The client hosts the view. Identitybox checks the action.</h2></div>
<div>
<p>After you sign in and authorize a workspace, the assistant can call an Identitybox tool for that workspace. Identitybox returns the records your account can see and identifies the interface that displays them. A client with MCP Apps support renders that interface inside the conversation. A text-only client can present the same data in its reply.</p>
<p>The embedded view sends searches, page changes and confirmed decisions through the chat client, which handles the access token. Identitybox applies the same tenant permissions, decision checks and audit trail used in its web workspace. A user who can read reports still needs separate approval or reviewer authority to make a decision.</p>
<a class="textlink" href="https://modelcontextprotocol.io/extensions/apps/overview">Read the official MCP Apps overview ↗</a>
</div>
</section>
