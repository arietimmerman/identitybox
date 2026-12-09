import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { databaseMigrations } from '../../src/platform/database/migrations.registry';

const skip = !process.env.TEST_ADMIN_DATABASE_URL;
async function disposable(work: (db: DataSource) => Promise<void>) {
  const url = new URL(process.env.TEST_ADMIN_DATABASE_URL!);
  const admin = await new DataSource({ type: 'postgres', url: url.toString() }).initialize();
  const name = `baseline_${randomUUID().replaceAll('-', '')}`;
  let db: DataSource | undefined;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    url.pathname = `/${name}`;
    db = await new DataSource({
      type: 'postgres',
      url: url.toString(),
      migrations: databaseMigrations,
    }).initialize();
    await work(db);
  } finally {
    if (db?.isInitialized) await db.destroy();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.destroy();
  }
}

test(
  'fresh baseline initializes once with tenant security and no retired schema',
  { skip },
  async () => {
    await disposable(async (db) => {
      assert.equal(
        (await db.runMigrations({ transaction: 'all' })).length,
        databaseMigrations.length,
      );
      assert.equal((await db.runMigrations({ transaction: 'all' })).length, 0);
      assert.equal((await db.query("SELECT to_regclass('internal_roles') AS name"))[0].name, null);
      const tables =
        await db.query(`SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition
      AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped)`);
      for (const table of tables) {
        assert.equal(table.relrowsecurity, true, table.relname);
        assert.equal(table.relforcerowsecurity, true, table.relname);
      }
      assert.ok((await db.query('SELECT name FROM history_types')).length > 0);
      assert.equal((await db.query('SELECT id FROM tenants')).length, 0);
      const [tenant] = await db.query(
        "INSERT INTO tenants(name) VALUES('Canonical rules') RETURNING id",
      );
      for (const rule of [
        { type: 'attribute', attribute: 'department', value: 'Operations' },
        {},
        { type: null },
      ]) {
        await assert.rejects(
          db.query('INSERT INTO roles(tenant_id,name,assignment_rule) VALUES($1,$2,$3)', [
            tenant.id,
            'Retired',
            rule,
          ]),
          { code: '23514' },
        );
      }
      await db.query('INSERT INTO roles(tenant_id,name,assignment_rule) VALUES($1,$2,$3)', [
        tenant.id,
        'Canonical',
        { type: 'filter', filter: { kind: 'all', children: [] } },
      ]);
    });
  },
);

test('existing schemas fail without deleting or rewriting data', { skip }, async () => {
  await disposable(async (db) => {
    await db.query(
      "CREATE TABLE tenants(id integer PRIMARY KEY,name text); INSERT INTO tenants VALUES(1,'Keep me')",
    );
    await assert.rejects(db.runMigrations({ transaction: 'all' }), /Explicitly recreate/);
    assert.deepEqual(await db.query('SELECT * FROM tenants'), [{ id: 1, name: 'Keep me' }]);
  });
});
