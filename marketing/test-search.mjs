import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer as staticServer} from 'node:http';
import {readFile} from 'node:fs/promises';

// Deliberately use a plain file server: no marketing API or route rewrites.
test('website search works on static hosting at desktop and mobile sizes', async () => {
  const server = staticServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname.includes('..')) throw Error();
      const file = pathname === '/' ? '/index.html' : pathname;
      const data = await readFile(new URL('./public' + file, import.meta.url));
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html');
      res.end(data);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true});
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({width,height:1000});
      await page.goto(origin);
      // The landmark has the same accessible name; target its input explicitly.
      const search = page.locator('#site-search-input');
      await search.fill('Workday');
      await page.waitForFunction(() => document.querySelector('.site-search-status').textContent.includes('results'));
      assert.ok(await page.locator('.site-search-results a').count());
      assert.ok(await page.locator('.site-search-results mark').count());
      const panel = await page.locator('.site-search-results').boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width + 1, `search panel outside viewport at ${width}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow at ${width}`);
      await page.screenshot({path:`/tmp/identitybox-search-${width}.png`});
      await page.locator('.site-search-results a').filter({hasText:'Workday'}).first().click();
      assert.equal((await page.locator('h1').count()) > 0, true);
      await search.fill('zzzz-unfindable');
      await page.getByRole('status').filter({hasText:'No results'}).waitFor();
      await search.press('Escape');
      assert.equal(await page.locator('.site-search-results').isVisible(), false);
      await page.keyboard.press('Control+k');
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
      await search.fill('provisioning');
      await page.waitForFunction(() => document.querySelector('.site-search-results a'));
      await search.press('ArrowDown');
      assert.equal(await page.locator('.site-search-results a').first().evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.locator('.site-search-results a').nth(1).evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
      await search.fill('[no-such-value]');
      await page.getByRole('status').filter({hasText:'No results'}).waitFor();
    }
    await page.goto(origin + '/updates.html');
    assert.ok(await page.locator('#updates article').count());
    await page.route('**/search-index.json', route => route.abort());
    await page.reload();
    await page.locator('#site-search-input').fill('roles');
    await page.getByRole('status').filter({hasText:'could not load'}).waitFor();
    await page.unroute('**/search-index.json');
    await page.locator('#site-search-input').fill('role');
    await page.waitForFunction(() => document.querySelector('.site-search-results a'));
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
});
