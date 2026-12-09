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
if(document.querySelector('#updates')){
fetch('/api/updates').then(r=>{if(!r.ok)throw Error();return r.json()}).then(items=>{const target=document.querySelector('#updates');for(const item of items){const card=document.createElement('article');const date=document.createElement('time');date.dateTime=item.date;date.textContent=new Date(item.date+'T12:00:00Z').toLocaleDateString('en',{year:'numeric',month:'long',day:'numeric'});const title=document.createElement('h3');title.textContent=item.title;const body=document.createElement('p');body.textContent=item.summary;const copy=document.createElement('div');copy.className='update-copy';const meta=document.createElement('div');meta.className='update-meta';const version=document.createElement('span');version.className='release-version';version.textContent='Release '+item.version;meta.append(version,date);copy.append(meta,title,body);card.className='update';card.id=item.id;card.append(copy);if (item.image && /^\/screenshots\/[a-z0-9-]+\.(png|webp)$/.test(item.image)) {
  const figure = document.createElement('figure');
  figure.className = 'product-shot';
  const fullSize = document.createElement('a');
  fullSize.className = 'shot-link';
  fullSize.href = item.image;
  fullSize.setAttribute('aria-label', 'View full-size screenshot of ' + item.title);
  const image = document.createElement('img');
  image.src = item.image;
  image.alt = item.imageAlt || item.title;
  image.loading = 'lazy';
  image.width = 1440;
  image.height = 1000;
  fullSize.append(image);
  const caption = document.createElement('figcaption');
  if (item.imageCaption) caption.append(item.imageCaption);
  const link = document.createElement('a');
  link.href = item.image;
  link.textContent = 'View full size';
  caption.append(link);
  figure.append(fullSize, caption);
  card.append(figure);
}
target.append(card)}}).catch(()=>{document.querySelector('#updates').textContent='Updates are temporarily unavailable. Please try again later.'});

}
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
