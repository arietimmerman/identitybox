import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { workspacePath } from '../../src/platform/config/workspace-paths';
import {
  TenantPageController,
  WebHtmlShell,
} from '../../src/interfaces/http/tenant-page.controller';

test('tenant HTML exposes demo metadata to crawlers and drops it when publication stops', async () => {
  const originalOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://demo.example.test';
  const id = '9f1f5df3-0fbe-4193-9ead-045c3b5494f8';
  const template = await readFile(workspacePath('apps/web/index.html'), 'utf8');
  let published = true;
  let queries = 0;
  @Module({
    controllers: [TenantPageController],
    providers: [
      { provide: WebHtmlShell, useValue: { read: async () => template } },
      {
        provide: DataSource,
        useValue: {
          query: async (sql: string, parameters: unknown[]) => {
            assert.equal(sql, 'SELECT * FROM public_demo($1)');
            assert.deepEqual(parameters, [id]);
            queries++;
            return published ? [{ id, name: 'Demo $& " </title><script>bad</script>' }] : [];
          },
        },
      },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    for (const suffix of ['', '/', '/?utm_source=share']) {
      const response = await fetch(`${base}/tenant-pages/${id}${suffix}`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type')!, /text\/html/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const html = await response.text();
      assert.match(html, /Demo \$&amp; &quot; &lt;\/title&gt;&lt;script&gt;bad/);
      assert.ok(!html.includes('<script>bad'));
      assert.ok(html.includes(`rel="canonical" href="https://demo.example.test/${id}/"`));
      assert.ok(html.includes(`property="og:url" content="https://demo.example.test/${id}/"`));
      for (const key of ['og:image', 'twitter:image'])
        assert.ok(html.includes(`${key}" content="https://demo.example.test/social/limosa.png"`));
      assert.match(html, /name="twitter:card" content="summary_large_image"/);
      assert.match(html, /property="og:image:width" content="1200"/);
      assert.match(html, /Browse without signing in/);
      assert.match(html, /<div id="app"><\/div>/);
      assert.match(html, /src="\/src\/main.ts"/);
    }
    published = false;
    const privateResponse = await fetch(`${base}/tenant-pages/${id}/`);
    assert.equal(await privateResponse.text(), template);
    assert.equal(queries, 4);
    assert.equal((await fetch(`${base}/tenant-pages/not-a-tenant`)).status, 400);
    assert.equal(queries, 4);
    assert.equal((await fetch(`${base}/mcp`)).status, 404);
  } finally {
    await app.close();
    if (originalOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = originalOrigin;
  }
});
