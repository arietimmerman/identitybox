import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {searchPages, normalizeQuery} from './public/site-search.mjs';
import {plainText, writeSearchIndex} from './scripts/search-index.mjs';
import {createServer} from './server.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run = promisify(execFile);

const entries = [
  {url:'/z.html',canonicalUrl:'https://example.test/z',title:'Access reviews',text:'Certify assigned memberships.'},
  {url:'/a.html',canonicalUrl:'https://example.test/a',title:'Applications',text:'Request access and review permissions.'},
  {url:'/b.html',canonicalUrl:'https://example.test/b',title:'Café integration',text:'Équipe and directories.'},
];
test('agent matcher normalizes accents, requires every term and ranks titles before body matches', () => {
  assert.deepEqual(searchPages(entries,'ACCESS review').map(entry=>[entry.url,entry.score]),[['/z.html',20],['/a.html',2]]);
  assert.equal(searchPages(entries,'cafe equipe')[0].url,'/b.html');
  assert.deepEqual(searchPages(entries,'access unknown'),[]);
  assert.deepEqual(searchPages(entries,'   '),[]);
  assert.deepEqual(searchPages(entries,'[<script>.*'),[]);
  assert.equal(normalizeQuery('a'.repeat(199)+' '+'tail'),'a'.repeat(199));
  assert.equal(searchPages(entries,'access',{limit:1}).length,1);
  assert.equal(searchPages(entries,'access',{limit:0}).length,0);
  assert.equal(entries[0].score,undefined);
  const ties=[{url:'/z',title:'Same',text:'term'},{url:'/a',title:'Same',text:'term'}];
  assert.deepEqual(searchPages(ties,'term').map(entry=>entry.url),['/a','/z']);
});
test('build exports public content, canonical citations, schema and discovery without shared navigation', async () => {
  const output = await mkdtemp(path.join(tmpdir(),'marketing-search-'));
  try {
    await writeSearchIndex({dir:{output},results:[{outputPath:path.join(output,'example.html'),content:'<html lang="en"><head><title>Café &amp; Reviews — Limosa Identitybox</title><link rel="canonical" href="https://example.test/features/reviews"><meta name="description" content="Review &amp; follow access."></head><body><nav>Repeated navigation</nav><main><h1>Café</h1><p>Access &#x26; evidence.</p><script>hidden secret</script><style>hidden styles</style></main><footer>Repeated footer</footer></body></html>'}]});
    const index=JSON.parse(await readFile(path.join(output,'search-index.json'),'utf8'));
    assert.deepEqual(index,[{url:'/example.html',canonicalUrl:'https://example.test/features/reviews',title:'Café & Reviews',description:'Review & follow access.',language:'en',text:'Café Access & evidence.'}]);
    const manifest=JSON.parse(await readFile(path.join(output,'search-manifest.json'),'utf8'));
    assert.equal(manifest.schemaVersion,1);
    assert.equal(manifest.index,'https://example.test/search-index.json');
    assert.equal(manifest.pageCount,1);
    const schema=JSON.parse(await readFile(path.join(output,'search-index.schema.json'),'utf8'));
    assert.equal(schema.$id,'https://example.test/search-index.schema.json');
    assert.ok(schema.items.required.includes('canonicalUrl'));
    const guide=await readFile(path.join(output,'llms.txt'),'utf8');
    assert.ok(guide.includes('https://example.test/features/reviews'));
    assert.ok(guide.includes(manifest.index));
    assert.equal(plainText('Bad &#x110000; &#0; &lt;literal&gt;'),'Bad \ufffd \ufffd <literal>');
  } finally {await rm(output,{recursive:true,force:true});}
});

test('public discovery routes serve readable data and the CLI returns the shared ranked matches', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [route, type] of [['/search-index.json','application/json'],['/search-manifest.json','application/json'],['/search-index.schema.json','application/schema+json'],['/llms.txt','text/plain'],['/site-search.mjs','text/javascript']]) {
      const response = await fetch(base + route);
      assert.equal(response.status, 200, route);
      assert.ok(response.headers.get('content-type').startsWith(type), route);
      assert.ok((await response.text()).length, route);
    }
    const index = await (await fetch(base + '/search-index.json')).json();
    const result = await run(process.execPath, [new URL('./scripts/search-site.mjs', import.meta.url).pathname, 'access reviews']);
    assert.deepEqual(JSON.parse(result.stdout), searchPages(index, 'access reviews'));
    const robots = await (await fetch(base + '/robots.txt')).text();
    assert.ok(robots.includes('Sitemap:'));
    assert.doesNotMatch(robots, /Disallow: \/(?:search|llms|resources)/);
  } finally {await new Promise(resolve => server.close(resolve));}
});
