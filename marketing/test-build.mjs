import {test} from 'node:test';
import {loadSiteConfig} from './scripts/site-config.mjs';
const defaults = loadSiteConfig({});
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('.', import.meta.url));
async function htmlFiles(dir) {
  return (await readdir(dir, {recursive:true})).filter(file => file.endsWith('.html')).sort();
}

test('clean Eleventy build reproduces all committed pages and supports a different public origin', async () => {
  const output = await mkdtemp(path.join(tmpdir(), 'marketing-build-'));
  const build = async (origin, productOrigin = defaults.productOrigin) => run(process.execPath, [path.join(root, 'scripts/build-pages.mjs')], {
    cwd: tmpdir(), // The compatibility entry point must not depend on the caller's directory.
    env: {...process.env, MARKETING_OUTPUT_DIR:output, MARKETING_PUBLIC_ORIGIN:origin, MARKETING_APP_ORIGIN:productOrigin, MARKETING_DEMO_PATH:new URL(defaults.demoUrl).pathname, MARKETING_MCP_PATH:new URL(defaults.mcpUrl).pathname},
  });
  try {
    await build(defaults.marketingOrigin);
    const files = await htmlFiles(output);
    assert.deepEqual(files, await htmlFiles(path.join(root, 'public')));
    const index = JSON.parse(await readFile(path.join(output, 'search-index.json'), 'utf8'));
    assert.equal(index.length, files.length);
    assert.deepEqual(index.map(entry => entry.url).sort(), files.map(file => '/' + file).sort());
    assert.ok(index.every(entry => entry.title && entry.description && entry.text && entry.language === 'en'));
    assert.equal(new Set(index.map(entry => entry.canonicalUrl)).size, files.length);
    for (const artifact of ['search-index.json', 'search-manifest.json', 'search-index.schema.json', 'llms.txt']) {
      assert.equal(await readFile(path.join(output, artifact), 'utf8'), await readFile(path.join(root, 'public', artifact), 'utf8'), `${artifact}: regenerate the committed artifact`);
    }
    const directory = await readFile(path.join(output, 'resources.html'), 'utf8');
    const guide = await readFile(path.join(output, 'llms.txt'), 'utf8');
    for (const entry of index) {
      assert.ok(directory.includes(`href="${new URL(entry.canonicalUrl).pathname}"`), `directory missing ${entry.canonicalUrl}`);
      assert.ok(guide.includes(entry.canonicalUrl), `agent guide missing ${entry.canonicalUrl}`);
    }
    assert.ok(index.find(entry => entry.url === '/updates.html').text.includes('Release '));
    assert.ok(index.find(entry => entry.url === '/integrations/workday.html').text.includes('Workday'));
    assert.ok(files.includes('contact.html') && files.includes('privacy.html') && files.includes('terms.html'));
    for (const file of files) {
      const html = await readFile(path.join(output, file), 'utf8');
      assert.equal(html, await readFile(path.join(root, 'public', file), 'utf8'), `${file}: regenerate the committed HTML`);
      assert.doesNotMatch(html, /\{%|\{\{/, file);
      assert.match(html, /rel="search" type="application\/json" href="\/search-manifest.json"/, file);
      assert.match(html, /rel="help" type="text\/plain" href="\/llms.txt"/, file);
      if (file === 'statement.html') {
        assert.match(html, /href="\/statement.css"/);
        assert.doesNotMatch(html, /class="showcase-notice"|src="\/app.js"/);
        continue;
      }
      assert.match(html, /href="\/statement">Read more<\/a>/, file);
      assert.equal((html.match(/<header>/g) || []).length, 1, file);
      assert.equal((html.match(/<footer>/g) || []).length, 1, file);
      assert.ok(html.includes(`href="${defaults.demoUrl}"`), `${file}: missing demo link`);
      assert.match(html, /Try public demo/, file);
      assert.match(html, /<footer>[\s\S]*© \d{4} a11n B\.V\.[\s\S]*href="\/contact#company-details"[\s\S]*<\/footer>/, file);
    }
    await build('https://marketing.example', 'https://identity.limosa.io');
    const customIndex = JSON.parse(await readFile(path.join(output, 'search-index.json'), 'utf8'));
    assert.ok(customIndex.every(entry => new URL(entry.canonicalUrl).origin === 'https://marketing.example'));
    const manifest = JSON.parse(await readFile(path.join(output, 'search-manifest.json'), 'utf8'));
    for (const key of ['index', 'schema', 'engine', 'directory', 'sitemap']) assert.equal(new URL(manifest[key]).origin, 'https://marketing.example', key);
    assert.equal(manifest.pageCount, files.length);
    const schema = JSON.parse(await readFile(path.join(output, 'search-index.schema.json'), 'utf8'));
    assert.equal(schema.$id, 'https://marketing.example/search-index.schema.json');
    const customGuide = await readFile(path.join(output, 'llms.txt'), 'utf8');
    for (const entry of customIndex) assert.ok(customGuide.includes(entry.canonicalUrl));
    const sitemap = await readFile(path.join(output, 'sitemap.xml'), 'utf8');
    assert.equal((sitemap.match(/<loc>/g) || []).length, files.length);
    for (const file of files) {
      const html = await readFile(path.join(output, file), 'utf8');
      assert.match(html, /rel="canonical" href="https:\/\/marketing\.example\//, file);
      const canonical = html.match(/rel="canonical" href="([^"]+)"/)[1];
      const route = new URL(canonical).pathname;
      const image = '/social/' + (route.slice(1).replaceAll('/', '-') || 'home') + '.png';
      assert.ok(html.includes(`property="og:image" content="https://marketing.example${image}"`), file);
      assert.ok(html.includes(`name="twitter:image" content="https://marketing.example${image}"`), file);
      const png = await readFile(path.join(root, 'public', image));
      assert.equal(png.readUInt32BE(16), 1200);
      assert.equal(png.readUInt32BE(20), 630);
      assert.ok(sitemap.includes(`<loc>${canonical}</loc>`), file);
      if (defaults.productOrigin !== 'https://identity.limosa.io') assert.ok(!html.includes(defaults.productOrigin), `${file}: old product host remains`);
      if (file === 'statement.html') continue;
      assert.match(html, /class="product-link" href="https:\/\/identity\.limosa\.io\/"/, file);
      assert.ok(html.includes(`href="${new URL(new URL(defaults.demoUrl).pathname, 'https://identity.limosa.io').href}"`), `${file}: demo should move with product`);
      if (['index.html','ai.html','integrations.html'].includes(file)) assert.ok(html.includes(new URL(new URL(defaults.mcpUrl).pathname, 'https://identity.limosa.io').href), file);
    }
  } finally {
    await rm(output, {recursive:true, force:true});
  }
});
