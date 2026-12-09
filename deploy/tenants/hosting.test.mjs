import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  validateRelease,
  atomicJson,
  databaseUrl,
  identifier,
} from "./hosting.mjs";
const release = {
  id: "2026.11.1",
  line: "2026.11",
  image: "sha256:" + "a".repeat(64),
  migrations: ["Baseline1790000000000"],
};
test("release manifests reject mutable images, traversal, and unreviewed migration lists", () => {
  assert.equal(validateRelease(release), release);
  for (const change of [
    { id: undefined },
    { line: undefined },
    { image: "identitybox:latest" },
    { id: "../other" },
    { line: "" },
    { migrations: [] },
    { migrations: ["DROP DATABASE"] },
  ])
    assert.throws(() => validateRelease({ ...release, ...change }));
});
test("database credentials are scoped without losing connection options", () => {
  const url = new URL(
    databaseUrl(
      "postgres://admin:secret@localhost:5433/shared?sslmode=require",
      "tenant",
      "app",
      "a@b",
    ),
  );
  assert.equal(url.pathname, "/tenant");
  assert.equal(url.port, "5433");
  assert.equal(url.search, "?sslmode=require");
  assert.equal(decodeURIComponent(url.password), "a@b");
  assert.equal(identifier('a"b'), '"a""b"');
});
test("routing state is atomically replaced with private permissions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hosting-state-"));
  try {
    const file = join(dir, "routes.json");
    await atomicJson(file, { first: 1 });
    await atomicJson(file, { second: 2 });
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { second: 2 });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("release upgrades allow append-only history and reject downgrade/divergence", async () => {
  const { assertUpgrade } = await import("./lines.mjs");
  assert.doesNotThrow(() =>
    assertUpgrade(["Baseline1"], ["Baseline1", "Fix2"]),
  );
  assert.doesNotThrow(() => assertUpgrade(["Baseline1"], ["Baseline1"]));
  assert.throws(() => assertUpgrade(["Baseline1", "Fix2"], ["Baseline1"]));
  assert.throws(() =>
    assertUpgrade(["Baseline1", "Fix2"], ["Baseline1", "Other2"]),
  );
});

test(
  "pooled tenant import preserves existing data, advances audit IDs, and rejects conflicts",
  { skip: !process.env.TEST_HOSTING_ADMIN_DATABASE_URL },
  async () => {
    // Explicit opt-in: creates and drops two disposable databases; requires npm run build.
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const { DataSource } = require("typeorm");
    const {
      databaseOptions,
    } = require("../../apps/api/dist/platform/database/data-source.js");
    const {
      createTenant,
    } = require("../../apps/api/dist/modules/tenants/tenant-create.js");
    const { connect, copyTenant } = await import("./hosting.mjs");
    const { randomUUID } = await import("node:crypto");
    const base = process.env.TEST_HOSTING_ADMIN_DATABASE_URL;
    const previousAdmin = process.env.ADMIN_DATABASE_URL;
    process.env.ADMIN_DATABASE_URL = base;
    const names = ["source", "target"].map(
      (n) => "ib_hosting_test_" + n + "_" + randomUUID().replaceAll("-", ""),
    );
    const control = await connect(base),
      sources = [],
      clients = [];
    try {
      for (const name of names) {
        await control.query(`CREATE DATABASE ${identifier(name)}`);
        const source = await new DataSource({
          ...databaseOptions(true),
          url: databaseUrl(base, name),
        }).initialize();
        sources.push(source);
        await source.runMigrations({ transaction: "all" });
        clients.push(await connect(databaseUrl(base, name)));
      }
      const incoming = await createTenant(
        sources[0],
        "Incoming",
        "incoming@example.test",
        false,
      );
      const existing = await createTenant(
        sources[1],
        "Existing",
        "existing@example.test",
        false,
      );
      await clients[0].query(
        "SELECT setval('audit_events_sequence_seq',1000000000,true)",
      );
      await copyTenant(clients[0], clients[1], incoming.id, { merge: true });
      assert.equal(
        (await clients[1].query("SELECT count(*)::int AS n FROM tenants"))
          .rows[0].n,
        2,
      );
      assert.equal(
        (
          await clients[1].query("SELECT name FROM tenants WHERE id=$1", [
            existing.id,
          ])
        ).rows[0].name,
        "Existing",
      );
      assert.ok(
        BigInt(
          (
            await clients[1].query(
              "SELECT nextval('audit_events_sequence_seq')::text AS n",
            )
          ).rows[0].n,
        ) > 1000000000n,
      );
      await assert.rejects(
        copyTenant(clients[0], clients[1], incoming.id, { merge: true }),
        /already contains/,
      );
      const conflicting = await createTenant(
        sources[0],
        "Conflict",
        "conflict@example.test",
        false,
      );
      await clients[0].query(
        "UPDATE history_types SET references_map='{\"conflict\":true}'::jsonb WHERE name=(SELECT name FROM history_types LIMIT 1)",
      );
      await assert.rejects(
        copyTenant(clients[0], clients[1], conflicting.id, { merge: true }),
        /Conflicting shared reference/,
      );
      assert.equal(
        (await clients[1].query("SELECT count(*)::int AS n FROM tenants"))
          .rows[0].n,
        2,
      );
    } finally {
      for (const client of clients) await client.end();
      for (const source of sources) await source.destroy();
      for (const name of names)
        await control.query(`DROP DATABASE IF EXISTS ${identifier(name)}`);
      await control.end();
      if (previousAdmin === undefined) delete process.env.ADMIN_DATABASE_URL;
      else process.env.ADMIN_DATABASE_URL = previousAdmin;
    }
  },
);

import { runtimeMode, runtimeContainers, workerKind } from "./runtime-mode.mjs";
test("runtime layout preserves old lines and compact mode uses one queue-capable container", () => {
  assert.equal(runtimeMode(), "separate");
  assert.equal(runtimeContainers({}).length, 2);
  assert.deepEqual(runtimeContainers({ runtimeMode: "compact" }), [
    { kind: "compact", entry: "compact", env: "worker" },
  ]);
  assert.equal(workerKind({ runtimeMode: "compact" }), "compact");
  assert.equal(workerKind({}), "worker");
  assert.throws(() => runtimeMode("unknown"));
});
