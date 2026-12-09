const showcaseNotice = document.querySelector('.showcase-notice');
if (showcaseNotice) {
  const dismissalKey = 'limosa.showcaseNotice.dismissed';
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(dismissalKey) === '1';
  } catch {
    // Storage can be disabled by browser privacy settings.
  }
  showcaseNotice.hidden = dismissed;
  showcaseNotice.querySelector('button').addEventListener('click', () => {
    showcaseNotice.hidden = true;
    try {
      localStorage.setItem(dismissalKey, '1');
    } catch {
      // The notice stays dismissed for this page.
    }
  });
}

// Keep native disclosures usable with touch, keyboard and without JavaScript.
const navGroups = [...document.querySelectorAll('.nav-group')];
for (const group of navGroups) {
  group.querySelector('summary').addEventListener('click', () => {
    if (!group.open) for (const other of navGroups) if (other !== group) other.open = false;
  });
}
document.addEventListener('click', event => {
  for (const group of navGroups) if (!group.contains(event.target)) group.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  for (const group of navGroups) if (group.open) {
    group.open = false;
    group.querySelector('summary').focus();
  }
});
for(const link of document.querySelectorAll('nav a')){const url=new URL(link.href);if(url.origin===location.origin && (url.pathname===location.pathname || (url.pathname==='/integrations' && location.pathname.startsWith('/integrations/'))))link.setAttribute('aria-current','page')}
const form=document.querySelector('form');form?.addEventListener('submit',async e=>{e.preventDefault();const status=document.querySelector('#form-status'),button=form.querySelector('button');button.disabled=true;status.textContent='Sending…';try{const response=await fetch('/api/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});if(!response.ok)throw Error();status.textContent='Thanks — your message has been received.';form.reset()}catch{status.textContent='We couldn’t confirm your message was sent. Please try again shortly.'}finally{button.disabled=false}});

// Progressive enhancement: all connector links remain available without JavaScript.
const catalog = document.querySelector('.connector-browser');
if (catalog) {
  const cards = [...catalog.querySelectorAll('.connector-tile')];
  const search = catalog.querySelector('#connector-search');
  const category = catalog.querySelector('#connector-category');
  const status = catalog.querySelector('#connector-status');
  const previous = catalog.querySelector('[data-page="previous"]');
  const next = catalog.querySelector('[data-page="next"]');
  const pageLabel = catalog.querySelector('.connector-page-label');
  const empty = catalog.querySelector('.connector-empty');
  const size = 8;
  const params = new URL(location.href).searchParams;
  search.value = params.get('q') || '';
  category.value = [...category.options].some(o => o.value === params.get('category')) ? params.get('category') : '';
  let current = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  status.tabIndex = -1;
  catalog.querySelector('.connector-controls').hidden = false;
  catalog.querySelector('.connector-pagination').hidden = false;
  function render(moveFocus = false) {
    const query = search.value.trim().toLocaleLowerCase();
    const filtered = cards.filter(card => (!category.value || card.dataset.category === category.value) && (!query || card.dataset.search.includes(query)));
    const pages = Math.max(1, Math.ceil(filtered.length / size));
    current = Math.min(current, pages);
    const visible = new Set(filtered.slice((current - 1) * size, current * size));
    cards.forEach(card => { card.hidden = !visible.has(card); });
    status.textContent = filtered.length ? `Showing ${(current - 1) * size + 1}–${Math.min(current * size, filtered.length)} of ${filtered.length} connections` : 'No matching connections';
    pageLabel.textContent = `Page ${current} of ${pages}`;
    previous.disabled = current === 1;
    next.disabled = current === pages;
    empty.hidden = filtered.length > 0;
    const url = new URL(location.href);
    for (const [key, value] of [['q', search.value.trim()], ['category', category.value], ['page', current > 1 ? String(current) : '']]) {
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    }
    history.replaceState(null, '', url);
    if (moveFocus) { status.focus({preventScroll:true}); catalog.scrollIntoView({block:'start'}); }
  }
  search.addEventListener('input', () => { current = 1; render(); });
  category.addEventListener('change', () => { current = 1; render(); });
  catalog.querySelector('.connector-reset').addEventListener('click', () => { search.value = ''; category.value = ''; current = 1; render(); search.focus(); });
  previous.addEventListener('click', () => { current--; render(true); });
  next.addEventListener('click', () => { current++; render(true); });
  render();
}

// The endpoint remains selectable without JavaScript or clipboard permission.
for (const button of document.querySelectorAll('[data-copy-mcp]')) {
  button.addEventListener('click', async () => {
    const status = button.parentElement.querySelector('.mcp-copy-status');
    try {
      await navigator.clipboard.writeText(button.dataset.copyMcp);
      status.textContent = 'MCP URL copied. Paste it into your assistant’s connection settings.';
    } catch {
      status.textContent = 'Select and copy the URL above, then paste it into your assistant.';
    }
  });
}

// Share one modal between editorial screenshots and the live release feed.
if (typeof HTMLDialogElement !== 'undefined' && HTMLDialogElement.prototype.showModal) {
  const viewer = document.createElement('dialog');
  viewer.className = 'screenshot-viewer';
  viewer.setAttribute('aria-labelledby', 'screenshot-viewer-title');
  viewer.innerHTML = `
    <div class="viewer-toolbar">
      <strong id="screenshot-viewer-title"></strong>
      <button type="button" autofocus>Close <span aria-hidden="true">×</span></button>
    </div>
    <div class="viewer-stage"><img alt=""></div>`;
  const title = viewer.querySelector('strong');
  const image = viewer.querySelector('img');
  const stage = viewer.querySelector('.viewer-stage');
  let opener;

  document.body.append(viewer);
  image.addEventListener('load', () => {
    stage.style.setProperty('--image-ratio', image.naturalWidth / image.naturalHeight);
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('.product-shot a[href^="/screenshots/"]');
    if (!link || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const figure = link.closest('figure');
    const preview = figure.querySelector('img');
    title.textContent = figure.querySelector('figcaption strong')?.textContent ||
      figure.closest('article')?.querySelector('h3')?.textContent || preview.alt;
    image.alt = preview.alt;
    image.src = link.href;
    opener = link;
    viewer.showModal();
  });
  viewer.querySelector('button').addEventListener('click', () => viewer.close());
  stage.addEventListener('click', event => {
    if (event.target === stage) viewer.close();
  });
  viewer.addEventListener('close', () => opener?.focus({preventScroll: true}));
}

const demoChooser = document.getElementById('demo-chooser');
if (demoChooser && typeof demoChooser.showModal === 'function') {
  for (const link of document.querySelectorAll('[data-demo-entry]')) {
    link.setAttribute('aria-haspopup', 'dialog');
    link.setAttribute('aria-controls', demoChooser.id);
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey ||
          event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      demoChooser.querySelector('.mcp-copy-status').textContent = '';
      demoChooser.showModal();
    });
  }
  demoChooser.querySelector('.demo-dismiss').addEventListener('click', () => demoChooser.close());
  // The instructions can be a same-page anchor when opened from the AI page.
  for (const link of demoChooser.querySelectorAll('a')) {
    link.addEventListener('click', () => demoChooser.close());
  }
}

// Search the build-time index. Works on any HTTP static host, without an API.
const siteSearch = document.querySelector('.site-search');
if (siteSearch) {
  const input = siteSearch.querySelector('input');
  const panel = siteSearch.querySelector('.site-search-results');
  const status = panel.querySelector('[role="status"]');
  const list = panel.querySelector('ol');
  let indexPromise;
  let generation = 0;
  const normalize = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const shortcut = siteSearch.querySelector('.search-shortcut');
  if (shortcut && /Mac|iPhone|iPad/.test(navigator.platform)) shortcut.textContent = '⌘ K';
  function highlight(target, value, terms) {
    // Use text nodes so source content and queries never become executable HTML.
    const escaped = terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp(escaped.join('|'), 'giu');
    let position = 0;
    for (const match of value.matchAll(pattern)) {
      target.append(value.slice(position, match.index));
      const mark = document.createElement('mark'); mark.textContent = match[0]; target.append(mark);
      position = match.index + match[0].length;
    }
    target.append(value.slice(position));
  }
  function close() {
    generation++;
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }
  async function search() {
    const request = ++generation;
    const query = normalize(input.value.trim()).slice(0, 200);
    if (!query) { close(); return; }
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    list.replaceChildren();
    status.textContent = 'Searching the website…';
    try {
      indexPromise ||= fetch('/search-index.json').then(response => {
        if (!response.ok) throw Error('Index unavailable');
        return response.json();
      }).catch(error => { indexPromise = null; throw error; });
      const entries = await indexPromise;
      if (request !== generation) return;
      const terms = query.split(/\s+/).filter(Boolean);
      const matches = entries.map(entry => {
        const title = normalize(entry.title), text = normalize(entry.text);
        return {...entry, score: terms.every(term => (title + ' ' + text).includes(term))
          ? terms.reduce((score, term) => score + (title.includes(term) ? 10 : 1), 0) : 0};
      }).filter(entry => entry.score).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
      status.textContent = matches.length ? `${matches.length} ${matches.length === 1 ? 'result' : 'results'}${matches.length > 20 ? ' · Showing the first 20' : ''}` : 'No results. Try a feature or integration name.';
      for (const entry of matches.slice(0, 20)) {
        const li = document.createElement('li'), link = document.createElement('a');
        const path = document.createElement('small'), title = document.createElement('strong'), excerpt = document.createElement('span');
        link.href = entry.url;
        path.className = 'search-result-path';
        const slug = entry.url.replace(/^\/|\.html$/g, '');
        const section = slug.startsWith('integrations/') ? 'Integrations' :
          ['access-requests','access-reviews','joiner-mover-leaver','provisioning','reporting','segregation-of-duties','roles-and-lifecycle','identity-inventory'].includes(slug) ? 'Platform' : 'Website';
        path.textContent = section + ' / ' + (slug === 'index' ? 'Home' : slug.split('/').pop().replaceAll('-', ' '));
        highlight(title, entry.title, terms);
        const position = normalize(entry.text).indexOf(terms[0]);
        const start = Math.max(0, position - 65);
        excerpt.className = 'search-result-excerpt';
        highlight(excerpt, (start ? '…' : '') + entry.text.slice(start, start + 180) + (entry.text.length > start + 180 ? '…' : ''), terms);
        const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        arrow.setAttribute('viewBox', '0 0 24 24'); arrow.setAttribute('width', '18'); arrow.setAttribute('height', '18');
        arrow.setAttribute('class', 'search-result-arrow'); arrow.setAttribute('aria-hidden', 'true');
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        line.setAttribute('d', 'M5 12h14m-5-5 5 5-5 5'); line.setAttribute('fill', 'none');
        line.setAttribute('stroke', 'currentColor'); line.setAttribute('stroke-width', '1.6');
        line.setAttribute('stroke-linecap', 'round'); line.setAttribute('stroke-linejoin', 'round'); arrow.append(line);
        link.append(path, title, excerpt, arrow); li.append(link); list.append(li);
      }
    } catch {
      if (request === generation) status.textContent = 'Search could not load. Type again to retry.';
    }
  }
  input.addEventListener('input', search);
  input.addEventListener('focus', () => { if (input.value.trim()) search(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); search(); }
  });
  siteSearch.addEventListener('keydown', event => {
    if (event.key === 'Escape') { input.focus(); close(); return; }
    const links = [...list.querySelectorAll('a')];
    if (!panel.hidden && links.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const current = links.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') links[(current + 1) % links.length].focus();
      else if (current <= 0) input.focus();
      else links[current - 1].focus();
    }
  });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault(); input.focus(); input.select();
    }
  });
  panel.querySelector('button').addEventListener('click', () => { input.focus(); close(); });
  document.addEventListener('click', event => { if (!siteSearch.contains(event.target)) close(); });
  siteSearch.addEventListener('focusout', event => { if (!siteSearch.contains(event.relatedTarget)) close(); });
}
