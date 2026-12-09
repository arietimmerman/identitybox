import {writeFile} from 'node:fs/promises';
import path from 'node:path';

export function plainText(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n) => {
      const code = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
    })
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[n])).replace(/\s+/g, ' ').trim();
}

export function searchIndexSchema(origin) {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: new URL('/search-index.schema.json', origin).href,
    title: 'Identitybox public website search index, version 1',
    description: 'Public marketing pages only. Full main-content text; no application or tenant data.',
    type: 'array',
    items: {
      type: 'object',
      required: ['url', 'canonicalUrl', 'title', 'description', 'language', 'text'],
      properties: {
        url: {type:'string', pattern:'^/[^?#]+\\.html$', description:'Generated HTML path; works without clean-URL rewrite rules.'},
        canonicalUrl: {type:'string', format:'uri', description:'Absolute canonical URL for discovery and citation.'},
        title: {type:'string', minLength:1},
        description: {type:'string', minLength:1},
        language: {type:'string', const:'en'},
        text: {type:'string', minLength:1, description:'Plain text from rendered main content, excluding shared navigation and scripts.'},
      },
    },
  };
}

export async function writeSearchIndex({results, dir}) {
  const entries = results.filter(page => page.outputPath?.endsWith('.html')).map(page => {
    const html = page.content;
    const canonicalUrl = plainText(html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1] || '');
    if (!/^https?:\/\//.test(canonicalUrl)) throw Error('Missing canonical URL: ' + page.outputPath);
    return {
      url: '/' + path.relative(dir.output, page.outputPath).split(path.sep).join('/'),
      canonicalUrl,
      title: plainText(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/ — Limosa Identitybox$/, ''),
      description: plainText(html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)?.[1] || ''),
      language: 'en',
      text: plainText(html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] || ''),
    };
  }).sort((a, b) => a.url.localeCompare(b.url, 'en'));
  if (!entries.length) return;
  const origin = new URL(entries[0].canonicalUrl).origin;
  const absolute = pathname => new URL(pathname, origin).href;
  const manifest = {
    schemaVersion: 1,
    name: 'Limosa Identitybox public website search',
    scope: 'Public marketing pages, integration guides and release news. No tenant or application API data.',
    index: absolute('/search-index.json'),
    schema: absolute('/search-index.schema.json'),
    engine: absolute('/site-search.mjs'),
    directory: absolute('/resources#site-directory'),
    sitemap: absolute('/sitemap.xml'),
    pageCount: entries.length,
    language: 'en',
    query: {
      execution: 'Download the static index and match locally. There is no HTTP query endpoint.',
      maxLength: 200,
      normalization: 'Trim, Unicode NFKD, remove combining marks, lowercase, truncate to 200 characters, trim again; split on whitespace.',
      matching: 'Every query term must be a substring of the normalized title or text.',
      ranking: 'Sum 10 per term found in the title, otherwise 1. Descending score, then English title order, then English URL order.',
      defaultLimit: 20,
      emptyQuery: 'No results',
    },
  };
  const guide = [
    '# Limosa Identitybox',
    '',
    '> Public identity governance and administration product website. This guide and the linked search data are static build artifacts.',
    '',
    '## Discovery and search',
    '',
    `- [Crawlable website directory](${manifest.directory}): every public page, with descriptions and ordinary HTML links.`,
    `- [Sitemap](${manifest.sitemap}): canonical page URLs.`,
    `- [Search manifest](${absolute('/search-manifest.json')}): index locations, schema version and matching rules.`,
    `- [Full-text search index](${manifest.index}): JSON array of title, description, main-content text, language, generated HTML path and absolute canonical URL.`,
    `- [Index JSON Schema](${manifest.schema}): version 1 format.`,
    `- [Matching module](${manifest.engine}): dependency-free JavaScript ES module; searchPages(entries, query, {limit: 20}) returns the same ranked matches as the website UI.`,
    '',
    'Fetch the index and search it locally; no browser, API key or query service is required. Prefer canonicalUrl when citing a page; url points to the generated HTML file for static hosts without rewrite rules. Read the linked page for full context and capability limits. The index contains public website content only, not tenant records or private application data.',
    '',
    '## Public pages',
    '',
    ...entries.map(entry => `- [${entry.title.replace(/[\[\]\\]/g, '\\$&')}](${entry.canonicalUrl}): ${entry.description}`),
    '',
  ].join('\n');
  for (const [file, value] of Object.entries({
    'search-index.json': entries,
    'search-index.schema.json': searchIndexSchema(origin),
    'search-manifest.json': manifest,
  })) await writeFile(path.join(dir.output, file), JSON.stringify(value, null, file === 'search-index.json' ? undefined : 2) + '\n');
  await writeFile(path.join(dir.output, 'llms.txt'), guide);
}
