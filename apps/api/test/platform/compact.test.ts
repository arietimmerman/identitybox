import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DataSource } from 'typeorm';

test(
  'compact runtime serves HTTP, dispatches durable jobs and closes its shared pool once',
  { skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.WORKER_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.PRODUCT_RELEASE_LINE = 'compact-test';
    process.env.PRODUCT_RELEASE = 'compact-test.1';
    process.env.HOSTING_CONTROL_TOKEN = 'compact-test-control-token';
    process.env.PORT = '0';
    const { adminSource } = await import('../../src/platform/database/data-source');
    const db = await adminSource().initialize();
    await db.runMigrations({ transaction: 'all' });
    const { startCompact } = await import('../../src/compact');
    const started = new Date();
    const runtime = await startCompact();
    const pool = runtime.app.get(DataSource);
    try {
      const address = runtime.app.getHttpServer().address();
      assert.ok(address && typeof address !== 'string');
      const port = address.port;
      const response = await fetch(`http://127.0.0.1:${port}/auth/hosting/health`, {
        headers: { 'X-Hosting-Token': 'compact-test-control-token' },
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).line, 'compact-test');
      let completed = false;
      for (let i = 0; i < 100; i++) {
        const [row] = await db.query(
          "SELECT EXISTS(SELECT 1 FROM identitybox_jobs.job WHERE name='schedules' AND state='completed' AND completed_on >= $1) AS done",
          [started],
        );
        if (row.done) {
          completed = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(completed, true);
      assert.equal(pool.isInitialized, true);
    } finally {
      await Promise.all([runtime.close(), runtime.close()]);
      await db.destroy();
    }
    assert.equal(runtime.app.getHttpServer().listening, false);
    assert.equal(pool.isInitialized, false);
  },
);
