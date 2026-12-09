---
title: "Identity governance in chat"
description: "Explore eight illustrated chats with Limosa Identitybox, from tracking access requests to measuring account correlation, assignment coverage and overdue reviews."
route: "/chat-examples"
permalink: "chat-examples.html"
---

{% from "components/chat-window.njk" import chatWindow, question, reply %}

<section class="chat-story chat-opening">
<div>
<p class="eyebrow">LIMOSA IDENTITYBOX IN CHAT</p>
<h1>“Was my access approved?”</h1>
<p class="lede">The next question is usually “Can I use it yet?” Connect your own assistant, such as ChatGPT, to Limosa Identitybox. It can look up the request and explain what still needs to happen, right in your conversation.</p>
<p>The chat windows below represent John’s chosen assistant. The examples use fictional records to illustrate the data and views Identitybox supplies.</p>
<div class="actions"><a class="button" href="#iga-metrics">Explore five IGA metrics ↓</a><a class="textlink" href="/ai#connect-assistant">Connect your assistant →</a></div>
</div>
{% call chatWindow("Finance Reader request") %}
{{ question("Was my Finance Reader request approved?") }}
{{ reply("Yes. Maya Chen approved your Finance Reader request this morning.") }}
{{ question("Can I open the ledger now?") }}
{{ reply("Delivery is still pending. There’s an open task for the Finance Operations team to add you to the ledger. Identitybox hasn’t confirmed the access yet.") }}
{% endcall %}
</section>

<section class="chat-story">
<div>
<p class="eyebrow">APPROVALS</p>
<h2>See the reason before you decide.</h2>
<p>John manages access to the ledger. When he asks what needs his attention, his assistant opens his assigned approvals in the conversation.</p>
<p>In clients that support <strong>MCP Apps</strong>, Identitybox can return a visual response with controls. John can read the justification, choose Approve or Deny, and confirm his decision with an optional comment.</p>
<a class="textlink" href="/mcp-apps">How Identitybox uses MCP Apps →</a>
</div>
{% call chatWindow("Ledger approvals", "Illustrated MCP App") %}
{{ question("Which ledger requests are waiting for me?") }}
{{ reply("You have one. Maya is asking for read access for the quarter-end close.") }}
<div class="chat-app">
<div class="chat-app-brand"><img src="/brand/favicon-32.png" alt="" width="20" height="20"> Limosa Identitybox</div>
<h3>Access approvals</h3>
<strong>Maya Chen · Add Ledger Reader</strong>
<p>Requested by Maya Chen</p>
<blockquote>“I need to reconcile the March ledger against the close report.”</blockquote>
<div class="chat-choices"><span>Approve</span><span>Deny</span></div>
</div>
{% endcall %}
</section>

<section class="chat-story">
<div>
<p class="eyebrow">REPORTING</p>
<h2>Turn a question into a working list.</h2>
<p>An account without a linked identity gives an administrator something specific to investigate. John can ask for a saved report by name and see the account records alongside the answer.</p>
<p>The reporting MCP App displays the report’s columns and lets John page through larger results. Text-only clients can return the same data in the conversation.</p>
</div>
{% call chatWindow("Unlinked ledger accounts", "Illustrated MCP App") %}
{{ question("Open our “Unlinked ledger accounts” report. Which accounts should I look into?") }}
{{ reply("Two ledger accounts have no linked identity. Check who owns each account before deciding whether to link it or investigate further.") }}
<div class="chat-app">
<div class="chat-app-brand"><img src="/brand/favicon-32.png" alt="" width="20" height="20"> Limosa Identitybox</div>
<h3>Unlinked ledger accounts</h3>
<table aria-label="Unlinked ledger accounts"><thead><tr><th>Account</th><th>Application</th></tr></thead><tbody><tr><td>close-temp</td><td>Finance Ledger</td></tr><tr><td>audit-export</td><td>Finance Ledger</td></tr></tbody></table>
<small>1–2 of 2 accounts</small>
</div>
{% endcall %}
</section>

<section class="metric-gallery" id="iga-metrics">
<div class="metric-intro">
<p class="eyebrow">GOVERNANCE METRICS IN CHAT</p>
<h2>Where does access need attention?</h2>
<p>Five questions John can ask as a tenant administrator. Each illustrated answer uses fictional dashboard figures and points to a specific follow-up.</p>
</div>
<div class="metric-grid">

{% call chatWindow("Account correlation") %}
{{ question("Are we getting better at linking accounts to identities?") }}
{{ reply("Yes. The count fell from 84 to 36 over three weeks. Of the 1,200 accounts in the latest snapshot, 3% still lack an identity link. Open those 36 records to check which belong to people and which are shared or service accounts.") }}
<figure class="metric-chart">
<figcaption>Accounts without an identity link</figcaption>
<table><tbody>
<tr><th scope="row">7 Oct</th><td><meter min="0" max="84" value="84" aria-label="7 October, 84 accounts"></meter></td><td>84</td></tr>
<tr><th scope="row">14 Oct</th><td><meter min="0" max="84" value="67" aria-label="14 October, 67 accounts"></meter></td><td>67</td></tr>
<tr><th scope="row">21 Oct</th><td><meter min="0" max="84" value="49" aria-label="21 October, 49 accounts"></meter></td><td>49</td></tr>
<tr><th scope="row">28 Oct</th><td><meter min="0" max="84" value="36" aria-label="28 October, 36 accounts"></meter></td><td>36</td></tr>
</tbody></table>
</figure>
{% endcall %}

{% call chatWindow("Assignment coverage") %}
{{ question("How much of the access we found can we explain?") }}
{{ reply("Of 2,000 memberships on active accounts, roles explain 1,600 and direct assignments explain another 200. Investigate the remaining 200 for missing identity links or access granted outside the assignment process.") }}
<div class="metric-readout"><b>90%</b><span>of observed memberships have a matching assignment</span></div>
<meter class="metric-fill" min="0" max="100" value="90" aria-label="Assignment coverage, 90 percent"></meter>
{% endcall %}

{% call chatWindow("Access delivery") %}
{{ question("Do people actually have the access they were assigned?") }}
{{ reply("In the latest snapshot, 480 of 500 expected identity, entitlement and account-type combinations were present. For the 20 still missing, check when the application was last read and whether any provisioning work is pending or failed.") }}
<div class="metric-readout"><b>96%</b><span>of assigned access observed on matching active accounts</span></div>
<meter class="metric-fill" min="0" max="100" value="96" aria-label="Desired access observed, 96 percent"></meter>
{% endcall %}

{% call chatWindow("Leaver access") %}
{{ question("Are any accounts still active after someone became inactive?") }}
{{ reply("I found seven accounts. One person can have several, so group the accounts by identity first. Then check the offboarding record and the last account observation before asking an application owner to intervene.") }}
<div class="metric-readout"><b>7</b><span>active accounts linked to inactive identities</span></div>
{% endcall %}

{% call chatWindow("Access certification") %}
{{ question("What’s holding up our overdue reviews?") }}
{{ reply("Twelve items remain undecided in active campaigns that have passed their due dates. Open those campaigns and group the outstanding items by reviewer so you can send a focused reminder.") }}
<div class="metric-readout"><b>12</b><span>review items still awaiting a decision</span></div>
{% endcall %}

</div>
<div class="actions"><a class="button" href="/ai#connect-assistant">Connect your assistant →</a><a class="textlink" href="/ai#your-assistant">Why use your own assistant? →</a></div>
</section>
