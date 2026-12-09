---
title: "Identity governance resources"
description: "Explore Identitybox product walkthroughs, implementation guidance, architecture, security and release notes."
permalink: "resources.html"
route: "/resources"
cta: true
---

{% from "components/workflow.njk" import workflow %}
{% from "components/screenshot.njk" import screenshot %}

<section class="page-hero"><p class="eyebrow">RESOURCES</p>

# Understand the product.<br>Plan the work ahead.

<p class="lede">Practical guides for identity teams, application owners and the people evaluating governance controls.</p></section>
<section><div class="feature-grid resource-guides">
{% for item in [["/environments", "ENVIRONMENTS", "Plan your environments and upgrades", "Fork private workspaces for development, testing and acceptance, and choose when production moves to a new release."], ["/workflows", "PRODUCT WALKTHROUGHS", "Follow three complete scenarios", "Joining and leaving, access requests, and review remediation—with diagrams and product screens."], ["/implementation", "IMPLEMENTATION", "Plan a controlled rollout", "Source readiness, correlation, policy configuration, pilot validation and operational responsibilities."], ["/architecture", "ARCHITECTURE", "Understand the system", "How inventory, governance, background execution and isolation fit together."], ["/security", "SECURITY", "Assess data and control boundaries", "Tenant isolation, authority, credentials, assistant data flows and deployment responsibilities."], ["/ai#connect-assistant", "AI SETUP", "Connect your assistant", "The public MCP endpoint and setup guidance for supported client connection patterns."], ["/evaluation", "EVALUATION", "Discuss pricing and support", "Explore the demo and prepare a focused commercial and technical evaluation."], ["/integrations", "CONNECTOR GUIDES", "Check your application scope", "Supported records, operations, credentials and configuration for each connection."], ["/updates", "PRODUCT RELEASES", "See what has changed", "Customer-facing updates with feature details and relevant limitations."]] %}
<article><a class="feature-card" href="{{ item[0] }}"><span class="card-index">{{ item[1] }}</span><h2>{{ item[2] }}</h2><p>{{ item[3] }}</p><span class="card-link">Read more <span aria-hidden="true">↗</span></span></a></article>
{% endfor %}
</div></section>

{% include "components/open-source.njk" %}

<section id="issues">

## Found a bug? Have an idea?

[Open an issue on GitHub]({{ site.issuesUrl }}) for bugs and feature requests. Search existing issues first; someone may already have reported it. For a bug, include your version, the steps to reproduce it, what you expected and what happened. A small example with synthetic data helps us investigate.

Keep credentials, personal information and customer data out of public reports. For a suspected security vulnerability, follow the [private reporting instructions in our security policy]({{ site.securityPolicyUrl }}).

For help with your deployment or a support agreement, [contact us](/contact?intent=support).

</section>


{% include "components/site-directory.njk" %}
