---
title: "Identity governance and administration, with AI"
description: "Open source identity governance. Govern the identity lifecycle, access requests, certification and provisioning. Configure and operate Identitybox through the web workspace or your AI assistant."
permalink: "index.html"
route: "/"
cta: true
homePage: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="ai-home-hero enterprise-home-hero">
<div class="home-hero-copy">

# <span>Who has access?</span> <em>Ask your own assistant.</em>

<p class="lede">Connect Limosa Identitybox to the AI assistant your team already uses. Ask why someone has access, compare the answer with your team’s policy, and prepare a review in the same conversation.</p>
<div class="actions"><a class="button" data-demo-entry href="{{ site.demoUrl }}">Try public demo ↗</a><a class="textlink" href="/contact?intent=demo">Book a guided demo →</a>
</div>

<p class="demo-hero-note">Open source identity governance. <a class="textlink" href="{{ site.repositoryUrl }}">View the code on GitHub ↗</a></p>
<p class="demo-hero-note">Explore the populated demo without signing in. Create your own workspace to configure and try changes.</p>
<p class="ai-hero-note"><a class="textlink" href="/ai#your-assistant">Why bring your own assistant? →</a></p></div>
<figure class="ai-hero-art"><img src="/illustrations/badge-access-review.webp" width="1200" height="900" fetchpriority="high" alt="An employee badge branches toward a folder stamped with a checkmark and a locked ledger. A speech bubble with a sparkle sits above the fork."></figure>
</section>
<section class="home-directory">
<div class="directory-intro">
<h2>Why Identitybox?</h2>
<p>Separate organizations, try changes in your own sandboxes, and choose how you configure and operate governance.</p>
</div>
<div>

- **Real multi-tenancy.** Each organization has its own data, configuration, authentication and audit boundary.
- **Forkable tenants.** Create independent test environments from an existing tenant. Forks start with schedules and remote integrations disabled; copied data is not anonymized. [Explore tenant forks →](/environments)
- **AI-native operation.** Configure and operate Identitybox through your own assistant, within your permissions. [Connect your assistant →](/ai)
- **API access.** Automate supported governance and configuration operations through the JSON management API, with discoverable operations and schemas. [Explore the platform →](/platform)
- **Transformation scripts.** Adapt identity and provisioning mappings with built-in transforms and custom JavaScript in an isolated runtime with execution limits. [Explore mappings and transforms →](/features/identity-inventory)

</div>
</section>
<section class="access-example">
<div>
<h2>Why can Maya open the finance workspace?</h2>
<p>Start with the person. Follow the account to the assignment that grants access, then check what the application reports.</p>
<a class="textlink" href="/features/identity-inventory">Explore the inventory →</a>
</div>
<figure class="access-trace">
<figcaption>Example access record</figcaption>
<dl>
<div><dt>Person</dt><dd>Maya Chen <small>Finance analyst</small></dd></div>
<div><dt>Assignment</dt><dd>Finance reporting <small>Granted through her analyst role</small></dd></div>
<div><dt>Observed access</dt><dd>Workspace reader <small>Membership reported by the application</small></dd></div>
</dl>
</figure>
</section>
<section class="home-directory">
<div class="directory-intro">
<h2>From the first account to the next review.</h2>
<p>Explore the controls your team uses as people join, change roles and leave.</p>
<a class="textlink" href="/features/roles-and-lifecycle">Explore roles and policy →</a>
</div>
{% include "components/governance-capabilities.njk" %}
</section>
<section class="tinted home-proof"><div class="feature-evidence"><div>

## A decision is the beginning. Follow what happens next.

Set who can request access and which roles they can request. Follow each request through approval, fulfillment and verification.

</div>
{{ screenshot("access-request-admin-detail", "Access request configuration") }}
</div>
{{ workflow([["Request", "A person asks for business access"], ["Approve", "Assigned reviewers decide"], ["Fulfill", "A connector or owner carries out the change"], ["Verify", "Target observations establish the result"]], "Access request to verified outcome") }}
<p class="note">Conceptual workflow. Approval, successful execution and observed access are separate evidence.</p>
<a class="textlink" href="/workflows#request">Follow the access request walkthrough →</a></section>
<section class="ai-enterprise"><div>

## Workforce context. Application reach.

Bring HR sources, directories and business applications into governance. See the supported inventory and write operations for each connection.

<a class="textlink" href="/integrations#connector-catalog">
Explore the connector catalog →
</a>
</div>

<div class="ai-enterprise-links">
<a href="/integrations/entra">Microsoft Entra ID <span>↗</span></a><a href="/integrations/workday">Workday <span>↗</span></a><a href="/integrations/successfactors">SAP SuccessFactors <span>↗</span></a><a href="/integrations/salesforce">Salesforce <span>↗</span></a><a href="/integrations/servicenow">ServiceNow <span>↗</span></a><a href="/integrations/scim">SCIM & custom applications <span>↗</span></a>
</div>
</section>
<section class="ai-home-intro"><div class="assistant-overview">
<div><h2>Keep the tools your team already knows.</h2>
<p>Keep the assistant and model your team uses. Connect Identitybox alongside your policy library and project tools to investigate access with the business context already at hand.</p>
<a class="textlink" href="/ai#your-assistant">See how a reviewer uses these connections →</a>
</div>

{% include "components/assistant-connections.njk" %}
</div>
{% include "components/ai-examples.njk" %}
<a class="textlink" href="/ai">
Explore full AI support and client setup →
</a>
</section>
{% include "components/mcp-start.njk" %}
{% include "components/ai-development.njk" %}
{% include "components/open-source.njk" %}
<section class="evaluation-guides">
<div><h2>Plan your pilot.</h2><p>Choose a source, a team and an access workflow to test together.</p></div>
<div class="guide-links">
<a href="/security">Assess security and data handling <span aria-hidden="true">→</span></a>
<a href="/implementation">Plan your implementation <span aria-hidden="true">→</span></a>
<a href="/evaluation">Discuss pricing and support <span aria-hidden="true">→</span></a>
</div>
</section>
