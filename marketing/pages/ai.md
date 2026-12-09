---
title: "AI-assisted identity governance"
description: "Bring your own AI assistant to Limosa Identitybox. Use the tools and resources your team already knows, with workspace permissions and revocable access through MCP."
permalink: "ai.html"
route: "/ai"
cta: true
---

<section class="ai-page-hero">

<div>

<p class="eyebrow">BRING YOUR OWN ASSISTANT</p>

# Add identity governance<br><em>to your own assistant.</em>

<p class="lede">You choose the AI assistant. Limosa Identitybox connects to it through the Model Context Protocol (MCP) and supplies the access records, review queues and governance actions. There’s no separate Identitybox chatbot to adopt.</p>

<div class="actions">

<a class="button" href="#connect-assistant">
Connect your assistant ↓
</a>

<a class="textlink" href="/platform">
Explore the platform →
</a>

</div>

</div>

{% include "components/assistant-connections.njk" %}

</section>

<section id="your-assistant" class="tinted">
<p class="eyebrow">WHY BRING YOUR OWN ASSISTANT?</p>
<h2>“Maya moved teams. Does she still need ledger access?”</h2>
<figure class="assistant-case">
<figcaption>Evidence for Maya’s review <small>Illustrated example · open a source to inspect it</small></figcaption>
<div class="case-sources">
<details open><summary>Transfer ticket</summary><p>Maya moved from Finance to Sales Operations on 1 October. Her new duties cover sales forecasting.</p></details>
<details><summary>Finance policy</summary><p>Ledger Reader is for staff who reconcile the monthly close. An exception requires a finance owner’s approval.</p></details>
<details><summary>Identitybox access record</summary><p>The latest ledger import still shows Maya as a reader. Her Finance Reporting role includes that entitlement.</p></details>
</div>
<div class="case-finding"><strong>Your assistant’s summary</strong><p>Maya still has Ledger Reader, but her new duties no longer include the monthly close. Ask the finance owner whether she needs an exception before deciding her review.</p></div>
</figure>
<div class="three-columns">
<article><h3>Use the context you already connected</h3><p>If your assistant can read the ticket and policy, ask it to compare both with Maya’s access in Identitybox. A reviewer can see the reason for the transfer and the evidence for a decision without copying records between tools.</p></article>
<article><h3>Choose where the conversation happens</h3><p>Use a compatible assistant your organization has approved, with the account, settings and working practices your team already knows. Your organization chooses which other resources the assistant can consult.</p></article>
<article><h3>Control the Identitybox connection</h3><p>You authorize a specific workspace and can disconnect the client later. Each system enforces its own permissions. Reading a transfer ticket gives the assistant context; changing Maya’s access requires the appropriate authority in Identitybox.</p></article>
</div>
<a class="textlink" href="/security#assistant-data">See how assistant access and data handling work →</a>
</section>

<section>

<div class="section-heading">

<div>

<p class="eyebrow">AI ACROSS THE WHOLE WORKFLOW</p>

## From initial setup<br>to everyday operation.

</div>

Every registered management operation is discoverable and callable by AI. New registered operations become available through the same interface.

</div>

<div class="ai-coverage">

<article>

<span>
01
</span>

### Applications & accounts

Discover connectors, configure connections, test access, preview accounts and run aggregation.

</article>

<article>

<span>
02
</span>

### Identities & mappings

Configure identity attributes, source mappings and correlation; explore connected account inventory.

</article>

<article>

<span>
03
</span>

### Roles & policies

Manage roles and assignments, configure access workflows and maintain governance settings.

</article>

<article>

<span>
04
</span>

### Requests & decisions

Submit requests, inspect assigned approval context and carry out authorized decisions.

</article>

<article>

<span>
05
</span>

### Reviews & fulfillment

Configure certification, complete assigned reviews and follow manual fulfillment work.

</article>

<article>

<span>
06
</span>

### Tasks, reports & history

Run supported jobs, follow progress, query reports and investigate changes and provisioning outcomes.

</article>

</div>

</section>

<section class="ai-home-architecture">

{% include "components/ai-architecture.njk" %}

<div class="ai-boundaries">

<article>

### Full capability, scoped authority

The assistant uses the connected user’s current permissions. Ownership, reviewer eligibility, tenant isolation and configured approval rules still apply.

</article>

<article>

### Connect once, act with context

Sign-in and consent remain interactive. External provider setup and credentials are prerequisites; connecting an assistant does not grant rights in those systems.

</article>

<article>

### Follow execution to its outcome

Starting a task or approving access does not prove provisioning succeeded. Assistants can follow job progress and inspect the resulting evidence.

</article>

</div>

</section>

<section>

<p class="eyebrow">START WITH THE WORK YOU NEED DONE</p>

## A conversation with purpose.

{% include "components/ai-examples.njk" %}

[See example conversations →](/chat-examples)

[How Identitybox uses MCP Apps for reviews, approvals and reports →](/mcp-apps)

</section>

{% include "components/mcp-start.njk" %}

<section id="client-guides" class="mcp-guides">

<p class="eyebrow">CONNECT THE ASSISTANT YOU ALREADY USE</p>

## A few steps to your first conversation.

Add the public URL above using **OAuth** and **Streamable HTTP**. When Identitybox opens, sign in, select or create a workspace, then choose **Approve & connect**. New users can complete these steps without registering beforehand.

<div class="three-columns">
<article id="chatgpt">

### ChatGPT

1. Open **Plugins**, select **+**, then **Add custom MCP server**. In the legacy interface, use **Settings → Apps → Create** instead.
2. Name it **Limosa Identitybox**, paste the MCP URL and choose OAuth. Review the connection warning and create the plugin/app.
3. Complete Identitybox sign-in and workspace consent, then enable the connection in your conversation.

Custom MCP availability depends on your account and workspace permissions. Your administrator may need to create or approve the connection.

[OpenAI setup guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

</article>
<article id="claude">

### Claude

1. Open **Customize → Connectors → + Add → Add custom connector**. Organization owners can add a connector under **Organization settings → Connectors → Add → Custom → Web**.
2. Name it **Limosa Identitybox** and paste the MCP URL. Choose **Sign in now** and **Register automatically** for the OAuth client when those choices appear.
3. Complete Identitybox sign-in and workspace consent, then enable the connector for your conversation.

Identitybox supports automatic client registration; choose that option rather than Claude’s published-identity option. Organization permissions apply.

[Claude setup guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

</article>
<article id="copilot">

### Microsoft 365 Copilot

1. In **Copilot Studio**, open your agent’s **Tools → Add a tool → New tool → Model Context Protocol**.
2. Enter **Limosa Identitybox** and the MCP URL. Select **OAuth 2.0 → Dynamic discovery**.
3. Create the connection, sign in to Identitybox, choose your workspace and approve access. Add the tool to the agent and test it.
4. Publish the agent to Microsoft 365 Copilot through your organization’s supported channel and approval process.

This is an agent setup path, not a URL pasted into an ordinary Copilot chat. Copilot Studio access, licensing and administrator policies apply.

[Microsoft MCP setup guide](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent)

</article>
</div>

<p class="note">Client instructions checked November 13, 2026. Menus and availability can change; the linked vendor guides are the source for current client requirements. These are setup instructions, not a claim that every client or plan has been certified.</p>

</section>
<section class="tinted">

## Already working in an organization’s workspace?

Open **API & AI connections → AI assistant (MCP)** in that workspace to copy its dedicated URL. It uses that workspace’s sign-in and access policies. The common URL is for creating or connecting workspaces you manage; it does not grant membership in somebody else’s organization.

## Start with a useful question.

> “Show me my workspace context, then help me configure my first application. Explain the settings I need and test the connection before importing.”

Your assistant can discover supported operations and guide configuration. You provide any external system permissions and credentials that the integration needs. You can revoke access from **API & AI connections** in your workspace.

</section>

{% include "components/ai-development.njk" %}

<section class="ai-faq">

<p class="eyebrow">A FEW PRACTICAL DETAILS</p>

## What full AI support means.

<details open>
<summary>Can AI configure the platform as well as read it?</summary>

Yes. The management interface supports reads and writes through MCP, including connector configuration, identity mappings, roles, workflows and governance administration. Each action is subject to the same validation and authorization as the web interface.

</details>

<details>
<summary>Does Identitybox include its own chat assistant?</summary>

No. You bring the compatible assistant you or your organization chose. Identitybox supplies governance data, tools and interactive views through MCP. Your chosen provider runs the assistant. You can also use the Identitybox web workspace on its own.

</details>

<details>
<summary>Does AI bypass approvals or manage external credentials for me?</summary>

No. Your current permissions and configured approval policies remain authoritative. Sign-in, consent and external provider authorization still require the appropriate people and credentials.

</details>

<details>
<summary>How does AI influence product development?</summary>

AI is the main driver behind our fast development cycles, helping turn ideas into implementation, tests and improvements. Human direction, review and validation remain part of the process. The release journal documents concrete changes without promising a fixed delivery cadence.

</details>

</section>
