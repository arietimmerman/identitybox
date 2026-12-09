---
title: "Product releases"
description: "Versioned Limosa Identitybox product improvements, explained for the people who use them."
permalink: "updates.html"
route: "/updates"
---

<section class="page-hero">

<p class="eyebrow">PRODUCT RELEASES</p>

# Progress you can follow.

<p class="lede">New capabilities, thoughtful improvements and clearer workflows. Explore what each version brings to the people using Limosa Identitybox.</p>

</section>

<section id="news">

<div class="release-heading">

<p class="eyebrow">THE RELEASE JOURNAL</p>

<span>
Calendar versions · Latest first
</span>

</div>

<div id="updates">
{% for item in updates %}
<article class="update" id="{{ item.id | escape }}">
<div class="update-copy">
<div class="update-meta"><span class="release-version">Release {{ item.version | escape }}</span><time datetime="{{ item.date | escape }}">{{ item.date | escape }}</time></div>
<h3>{{ item.title | escape }}</h3>
<p>{{ item.summary | escape }}</p>
</div>
{% if item.image %}
<figure class="product-shot">
<a class="shot-link" href="{{ item.image | escape }}" aria-label="View full-size screenshot of {{ item.title | escape }}"><img src="{{ item.image | escape }}" alt="{{ item.imageAlt | default(item.title) | escape }}" loading="lazy" width="1440" height="1000"></a>
<figcaption>{{ item.imageCaption | escape }} <a href="{{ item.image | escape }}">View full size</a></figcaption>
</figure>
{% endif %}
</article>
{% endfor %}
</div>

</section>
