import { runtimeMode, runtimeContainers, workerKind } from "./runtime-mode.mjs";
// Operator-only release-line hosting. No daemon, public Docker API, or customer commands.
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFile, mkdir, writeFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "dotenv";
import { setTimeout as delay } from "node:timers/promises";
import {
  identifier,
  databaseUrl,
  atomicJson,
  connect,
  command,
  backup,
  pgCommand,
  pgEnvironment,
  copyTenant,
  copyScheduledJobs,
  grantRuntime,
  initializeQueue,
  writeEnv,
  runtimeKeys,
  purgeTenant,
  loadConfig,
  catalog,
  releaseAssets,
  readRoutes,
  writeRoutes,
  ensureContainer,
  workerHealth,
} from "./hosting.mjs";
const literal = (x) => "'" + String(x).replaceAll("'", "''") + "'";
const admin = () => process.env.HOSTING_ADMIN_DATABASE_URL;
const url = (s) => (s ? databaseUrl(admin(), s.dbName) : admin());
const stateFile = (c) => join(c.stateDir, "lines.json");
async function lines(c) {
  try {
    return JSON.parse(await readFile(stateFile(c), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return {};
  }
}
export function assertUpgrade(source, destination) {
  if (
    destination.length < source.length ||
    source.some((n, i) => destination[i] !== n)
  )
    throw new Error(
      "Downgrades and divergent migration histories are not supported",
    );
}
async function history(db) {
  return (
    await db.query("SELECT name FROM migrations ORDER BY timestamp,id")
  ).rows.map((x) => x.name);
}
async function migrate(c, manifest, dbUrl, dir) {
  const file = join(dir, "migration.env");
  await writeEnv(file, { ADMIN_DATABASE_URL: dbUrl });
  try {
    await command([
      "docker",
      "run",
      "--rm",
      "--runtime",
      "runc",
      "--network",
      "host",
      "--read-only",
      "--env-file",
      file,
      manifest.image,
      "node",
      "apps/api/dist/cli.js",
      "migrate",
    ]);
  } finally {
    await writeFile(file, "", { mode: 0o600 });
  }
  const db = await connect(dbUrl);
  try {
    if (
      JSON.stringify(await history(db)) !== JSON.stringify(manifest.migrations)
    )
      throw new Error("Unexpected schema after migration");
  } finally {
    await db.end();
  }
}
async function cloneSchema(sourceUrl, name, dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const dump = join(dir, "schema.dump");
  await backup(sourceUrl, dump, true);
  const control = await connect(admin());
  try {
    await control.query(`CREATE DATABASE ${identifier(name)}`);
    await control.query(
      `REVOKE ALL ON DATABASE ${identifier(name)} FROM PUBLIC`,
    );
  } finally {
    await control.end();
  }
  const targetUrl = databaseUrl(admin(), name);
  const db = await connect(targetUrl);
  try {
    await db.query(
      'CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"',
    );
  } finally {
    await db.end();
  }
  const toc = await pgCommand("pg_restore", ["--list", dump], {
    env: pgEnvironment(targetUrl),
    capture: true,
  });
  const list = join(dir, "schema.list");
  await writeFile(
    list,
    toc
      .split("\n")
      .filter((l) => !/^\d+; \d+ \d+ SCHEMA - public /.test(l))
      .join("\n"),
    { mode: 0o600 },
  );
  await pgCommand(
    "pg_restore",
    [
      "--exit-on-error",
      "--no-owner",
      "--use-list",
      list,
      "--dbname",
      name,
      dump,
    ],
    { env: pgEnvironment(targetUrl) },
  );
  return targetUrl;
}
async function catalogSync(c, all) {
  // Replicas contain only public line metadata. Runtime roles cannot publish lines.
  for (const s of [null, ...Object.values(all)]) {
    if (s && s.phase !== "ready") continue;
    const db = await connect(url(s));
    try {
      await db.query("BEGIN");
      await db.query("DELETE FROM hosting_release_lines");
      for (const line of Object.values(all))
        await db.query(
          "INSERT INTO hosting_release_lines(id,label,release,ordinal,published) VALUES($1,$2,$3,$4,$5)",
          [
            line.line,
            line.label,
            line.manifest.id,
            line.ordinal,
            line.published && line.phase === "ready",
          ],
        );
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      await db.end();
    }
  }
}
async function ready(s) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const r = await fetch(
        `http://127.0.0.1:${s.route.port}/auth/hosting/health`,
        {
          headers: { "X-Hosting-Token": s.route.token },
          signal: AbortSignal.timeout(2000),
        },
      );
      const d = await r.json();
      if (r.ok && d.line === s.line && d.release === s.manifest.id) return;
    } catch {}
    await delay(1000);
  }
  throw new Error("Release-line API did not become ready");
}
async function start(c, s) {
  const dir = join(c.stateDir, s.tenant);
  for (const { kind, entry, env } of runtimeContainers(s))
    await ensureContainer(
      `ib-${s.tenant}-${kind}`,
      s.manifest.image,
      join(dir, env + ".env"),
      `apps/api/dist/${entry}.js`,
    );
  await workerHealth(s);
  await ready(s);
}
async function stop(s) {
  for (const { kind } of runtimeContainers(s).reverse())
    await command(["docker", "stop", `ib-${s.tenant}-${kind}`]);
}
export async function createLine(c, control, release, ordinal, label) {
  const manifest = await catalog(c, release),
    all = await lines(c);
  if (all[manifest.line])
    throw new Error("Line already exists; use patch for maintenance releases");
  if (
    !Number.isSafeInteger(ordinal) ||
    ordinal < 1 ||
    Object.values(all).some((s) => s.ordinal === ordinal)
  )
    throw new Error("A unique positive line ordering number is required");
  if (!label || label.length > 120)
    throw new Error("A short customer-facing label is required");
  const mode = runtimeMode(c.runtimeMode ?? "compact");
  await checkRuntime(manifest, mode);
  const env = parse(await readFile(c.runtimeEnvFile));
  if (!env.APP_ORIGIN || !env.OIDC_ENCRYPTION_KEY)
    throw new Error("Source runtime configuration is incomplete");
  for (const key of [
    "GOOGLE_APPLICATION_CREDENTIALS",
    "AZURE_FEDERATED_TOKEN_FILE",
    "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AWS_SHARED_CREDENTIALS_FILE",
    "AWS_CONFIG_FILE",
  ])
    if (env[key])
      throw new Error(
        `File credential ${key} requires container-compatible configuration`,
      );
  // Start from an operator-selected template. Existing older lines can seed a new line.
  const template = c.templateLine ? all[c.templateLine] : null;
  if (c.templateLine && (!template || template.phase !== "ready"))
    throw new Error("Template line unavailable");
  const source = await connect(url(template));
  const id =
    "line-" +
    createHash("sha256").update(manifest.line).digest("hex").slice(0, 20);
  const dir = join(c.stateDir, id);
  await mkdir(dir, { mode: 0o700 });
  const used = new Set([
    ...Object.values(all).map((s) => s.route.port),
    ...Object.values(await readRoutes(c)).map((r) => r.port),
  ]);
  let port = c.portBase;
  while (used.has(port)) port++;
  if (port > 65535) throw new Error("No available ports");
  const s = {
    tenant: id,
    runtimeMode: mode,
    line: manifest.line,
    label,
    ordinal,
    manifest,
    dbName: id.replaceAll("-", "_"),
    appRole: "ib_a_" + id.slice(5),
    queueRole: "ib_q_" + id.slice(5),
    phase: "creating",
    published: false,
    route: {
      state: "maintenance",
      port,
      release: manifest.id,
      token: randomBytes(32).toString("base64url"),
    },
  };
  all[s.line] = s;
  await atomicJson(stateFile(c), all);
  try {
    assertUpgrade(await history(source), manifest.migrations);
    const targetUrl = await cloneSchema(url(template), s.dbName, dir);
    const db = await connect(targetUrl);
    try {
      for (const table of ["migrations", "history_types"]) {
        const rows = (
          await source.query(
            `SELECT row_to_json(t)::text AS data FROM ${identifier(table)} t`,
          )
        ).rows;
        for (const row of rows)
          await db.query(
            `INSERT INTO ${identifier(table)} SELECT * FROM json_populate_record(NULL::${identifier(table)},$1::json)`,
            [row.data],
          );
      }
      await db.query(
        "SELECT setval(pg_get_serial_sequence('migrations','id'),coalesce((SELECT max(id) FROM migrations),1),true)",
      );
    } finally {
      await db.end();
    }
    await migrate(c, manifest, targetUrl, dir);
    const appPassword = randomBytes(32).toString("base64url"),
      queuePassword = randomBytes(32).toString("base64url");
    for (const [role, password] of [
      [s.appRole, appPassword],
      [s.queueRole, queuePassword],
    ]) {
      await control.query(
        `CREATE ROLE ${identifier(role)} LOGIN PASSWORD ${literal(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
      );
      await control.query(
        `GRANT CONNECT ON DATABASE ${identifier(s.dbName)} TO ${identifier(role)}`,
      );
    }
    const runtime = Object.fromEntries(
      runtimeKeys.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]),
    );
    Object.assign(runtime, {
      NODE_ENV: "production",
      DATABASE_URL: databaseUrl(targetUrl, s.dbName, s.appRole, appPassword),
      PRODUCT_RELEASE_LINE: s.line,
      PRODUCT_RELEASE: manifest.id,
      HOSTING_CONTROL_TOKEN: s.route.token,
      TENANT_HOSTING_ENABLED: "true",
      PORT: String(port),
      API_ERROR_LOG_FILE: "/tmp/api-errors.log",
      NODE_OPTIONS: "--max-old-space-size=256",
    });
    await writeEnv(join(dir, "api.env"), runtime);
    await writeEnv(join(dir, "worker.env"), {
      ...runtime,
      WORKER_DATABASE_URL: databaseUrl(
        targetUrl,
        s.dbName,
        s.queueRole,
        queuePassword,
      ),
    });
    const target = await connect(targetUrl);
    try {
      await grantRuntime(target, s.appRole, s.queueRole);
      await initializeQueue(target, s, dir);
    } finally {
      await target.end();
    }
    await releaseAssets(c, manifest);
    await start(c, s);
    s.phase = "ready";
    await atomicJson(stateFile(c), all);
    await catalogSync(c, all);
  } finally {
    await source.end();
  }
}
async function stageQueue(manifest, dbUrl, dir) {
  const file = join(dir, "queue.env");
  await writeEnv(file, { WORKER_DATABASE_URL: dbUrl });
  try {
    await command([
      "docker",
      "run",
      "--rm",
      "--runtime",
      "runc",
      "--network",
      "host",
      "--read-only",
      "--env-file",
      file,
      manifest.image,
      "node",
      "-e",
      "const B=require('pg-boss');const b=new B({connectionString:process.env.WORKER_DATABASE_URL,schema:'identitybox_jobs',max:2,supervise:false,schedule:false});b.on('error',()=>{});(async()=>{try{await b.start();await b.createQueue('scheduled-task',{retryLimit:8,retryDelay:30,retryBackoff:true,expireInSeconds:3600});}finally{await b.stop({graceful:false});}})().catch(()=>{process.exitCode=1});",
    ]);
  } finally {
    await writeFile(file, "", { mode: 0o600 });
  }
}
async function stage(c, source, from, to, job, parentDir) {
  const dir = join(parentDir, "attempt-" + randomUUID());
  await mkdir(dir, { mode: 0o700 });
  const name = "ib_stage_" + randomUUID().replaceAll("-", "");
  await atomicJson(join(dir, "stage.json"), {
    dbName: name,
    tenant: job.tenant_uuid,
    release: to.manifest.id,
  });
  const sourceManifest = from?.manifest ?? (await catalog(c, c.sharedRelease));
  const applied = await history(source);
  if (JSON.stringify(applied) !== JSON.stringify(sourceManifest.migrations))
    throw new Error("Source image must match the source schema exactly");
  assertUpgrade(applied, to.manifest.migrations);
  const targetUrl = await cloneSchema(url(from), name, dir);
  const db = await connect(targetUrl);
  try {
    const counts = await copyTenant(source, db, job.tenant_uuid);
    await atomicJson(join(dir, "counts.json"), counts);
    // Queue changes are migrated with the target runtime; no application worker ever starts here.
    await stageQueue(sourceManifest, targetUrl, dir);
    await copyScheduledJobs(source, db, job.tenant_uuid);
    await backup(targetUrl, join(dir, "before-migration.dump"));
  } finally {
    await db.end();
  }
  await migrate(c, to.manifest, targetUrl, dir);
  await stageQueue(to.manifest, targetUrl, dir);
  return { name, targetUrl, dir };
}
async function sourcePause(c, from) {
  if (from)
    await command(["docker", "stop", `ib-${from.tenant}-${workerKind(from)}`]);
  else for (const cmd of c.stopShared) await command(cmd);
}
async function sourceStart(c, from) {
  if (from)
    await command(["docker", "start", `ib-${from.tenant}-${workerKind(from)}`]);
  else for (const cmd of c.startShared) await command(cmd);
}
async function eligibility(db, tenant) {
  const r = (
    await db.query(
      `SELECT t.mode,t.lifecycle,
    EXISTS(SELECT 1 FROM oauth_clients WHERE tenant_id=t.id AND public_mcp_client_id IS NOT NULL) AS public_mcp,
    EXISTS(SELECT 1 FROM tenant_forks WHERE (tenant_id=t.id OR destination_id=t.id) AND status IN ('queued','running')) AS copying,
    EXISTS(SELECT 1 FROM aggregation_stage WHERE tenant_id=t.id) OR EXISTS(SELECT 1 FROM aggregation_runs WHERE tenant_id=t.id AND status='running') AS aggregating
    FROM tenants t WHERE id=$1`,
      [tenant],
    )
  ).rows[0];
  if (
    !r ||
    r.mode !== "production" ||
    r.lifecycle !== "ready" ||
    r.public_mcp ||
    r.copying ||
    r.aggregating
  )
    throw new Error("Tenant is no longer eligible");
}
export async function move(c, control, all, from, job, rehearse = false) {
  const to = all[job.target_line];
  if (
    !to ||
    !to.published ||
    to.phase !== "ready" ||
    (from && to.ordinal <= from.ordinal)
  )
    throw new Error("Target line unavailable");
  await ready(to);
  const source = await connect(url(from));
  const dir = join(
    c.stateDir,
    "moves",
    job.operation_id + (rehearse ? "-rehearsal" : ""),
  );
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const journal = {
    tenant: job.tenant_uuid,
    operation: job.operation_id,
    from: from?.line ?? null,
    to: to.line,
    release: to.manifest.id,
    phase: "preparing",
  };
  const save = () => atomicJson(join(dir, "state.json"), journal);
  await save();
  let paused = false,
    target;
  try {
    await eligibility(source, job.tenant_uuid);
    if (rehearse) {
      const staging = await stage(c, source, from, to, job, dir);
      journal.stage = staging.name;
      journal.stageDir = staging.dir;
      journal.phase = "rehearsed";
      await save();
      return;
    }
    const rehearsal = JSON.parse(
      await readFile(
        join(
          c.stateDir,
          "moves",
          job.operation_id + "-rehearsal",
          "state.json",
        ),
        "utf8",
      ),
    );
    if (rehearsal.phase !== "rehearsed" || rehearsal.release !== to.manifest.id)
      throw new Error(
        "Rehearse this request against the current target patch first",
      );
    paused = true;
    await sourcePause(c, from);
    await eligibility(source, job.tenant_uuid);
    // Locking every tenant table drains transactions already past their runtime check.
    await source.query("BEGIN");
    const tables = (
      await source.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition
      AND (c.relname='tenants' OR EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped)) ORDER BY c.relname`)
    ).rows;
    await source.query("SET LOCAL lock_timeout='10s'");
    for (const t of tables)
      await source.query(
        `LOCK TABLE ${identifier(t.relname)} IN SHARE ROW EXCLUSIVE MODE`,
      );
    const fenced = await source.query(
      "UPDATE tenant_deployments SET state='moving',updated_at=now(),tenant_name=(SELECT name FROM tenants WHERE id=$1),manager_ids=ARRAY(SELECT manager_id FROM managed_tenants WHERE tenant_id=$1) WHERE tenant_uuid=$1 AND operation_id=$2 AND state='queued' RETURNING *",
      [job.tenant_uuid, job.operation_id],
    );
    if (fenced.rowCount !== 1) throw new Error("Request changed");
    Object.assign(job, fenced.rows[0]);
    await source.query("COMMIT");
    journal.phase = "frozen";
    await save();
    const routes = await readRoutes(c);
    routes[job.tenant_uuid] = { ...to.route, state: "maintenance" };
    await writeRoutes(c, routes);
    journal.phase = "frozen";
    await save();
    const staging = await stage(c, source, from, to, job, dir);
    journal.stage = staging.name;
    journal.stageDir = staging.dir;
    await save();
    if (
      (await source.query("SELECT to_regclass('identitybox_jobs.job') AS tab"))
        .rows[0].tab
    )
      await source.query(
        "DELETE FROM identitybox_jobs.job WHERE name='scheduled-task' AND data->>'tenant_id'=$1 AND state IN ('created','retry')",
        [job.tenant_uuid],
      );
    await sourceStart(c, from);
    paused = false;
    const staged = await connect(staging.targetUrl);
    target = await connect(url(to));
    try {
      if (
        JSON.stringify(await history(target)) !==
        JSON.stringify(to.manifest.migrations)
      )
        throw new Error("Target schema changed");
      // Fence destination in the same transaction as the import, including queued work.
      await copyTenant(staged, target, job.tenant_uuid, {
        merge: true,
        beforeCommit: async () => {
          await target.query(
            `INSERT INTO tenant_deployments(tenant_uuid,tenant_name,manager_ids,operation_id,state,release,brand,requested_by,release_line)
          VALUES($1,$2,$3,$4,'moving',$5,$6,$7,$8)`,
            [
              job.tenant_uuid,
              job.tenant_name,
              job.manager_ids,
              job.operation_id,
              to.manifest.id,
              job.brand,
              job.requested_by,
              to.line,
            ],
          );
        },
      });
    } finally {
      await staged.end();
    }
    journal.phase = "imported";
    await save();
    await activate(c, control, source, target, to, job, journal, save);
  } catch (e) {
    await source.query("ROLLBACK");
    journal.error = "Operator recovery required";
    await save();
    throw e;
  } finally {
    await target?.end();
    await source.end();
    if (paused && journal.phase === "preparing") await sourceStart(c, from);
  }
}
async function activate(c, control, source, target, to, job, journal, save) {
  await ready(to);
  // Central listing survives archival of the old database. Runtime state remains authoritative locally.
  const values = [
    job.tenant_uuid,
    job.tenant_name,
    job.manager_ids,
    job.operation_id,
    to.manifest.id,
    job.brand,
    job.requested_by,
    to.line,
  ];
  if (source !== control)
    await control.query(
      `INSERT INTO tenant_deployments(tenant_uuid,tenant_name,manager_ids,operation_id,state,release,brand,requested_by,release_line)
    VALUES($1,$2,$3,$4,'dedicated',$5,$6,$7,$8) ON CONFLICT(tenant_uuid) DO UPDATE SET state='dedicated',release=$5,release_line=$8,operation_id=$4,manager_ids=$3,tenant_name=$2`,
      values,
    );
  await source.query(
    "UPDATE tenant_deployments SET state='dedicated',error=NULL,updated_at=now() WHERE tenant_uuid=$1",
    [job.tenant_uuid],
  );
  // This is the no-automatic-rollback boundary: jobs may execute after this commit.
  let staged;
  await target.query("BEGIN");
  try {
    const row = (
      await target.query(
        "SELECT state FROM tenant_deployments WHERE tenant_uuid=$1 AND operation_id=$2 FOR UPDATE",
        [job.tenant_uuid, job.operation_id],
      )
    ).rows[0];
    if (!row || !["moving", "local"].includes(row.state))
      throw new Error("Destination checkpoint mismatch");
    if (row.state === "moving") {
      staged = await connect(databaseUrl(admin(), journal.stage));
      await copyScheduledJobs(staged, target, job.tenant_uuid);
      await target.query(
        "UPDATE tenant_deployments SET state='local',updated_at=now() WHERE tenant_uuid=$1",
        [job.tenant_uuid],
      );
    }
    await target.query("COMMIT");
  } catch (e) {
    await target.query("ROLLBACK");
    throw e;
  } finally {
    await staged?.end();
  }
  journal.phase = "activated";
  await save();
  const routes = await readRoutes(c);
  routes[job.tenant_uuid] = { ...to.route, state: "ready" };
  await writeRoutes(c, routes);
  journal.phase = "ready";
  delete journal.error;
  await save();
}
export async function patch(c, control, all, line, release) {
  const s = all[line],
    manifest = await catalog(c, release);
  if (
    !s ||
    s.phase !== "ready" ||
    manifest.line !== line ||
    manifest.id === s.manifest.id
  )
    throw new Error("A different patch in the same ready line is required");
  await checkRuntime(manifest, runtimeMode(s.runtimeMode));
  assertUpgrade(s.manifest.migrations, manifest.migrations);
  if (
    Object.values(await readRoutes(c)).some(
      (r) => r.port === s.route.port && r.state !== "ready",
    )
  )
    throw new Error("Recover pending transfers before patching this line");
  const db = await connect(url(s)),
    dir = join(c.stateDir, s.tenant);
  try {
    // Do not migrate retained source records or overlap transfers.
    if (
      (
        await db.query(
          "SELECT 1 FROM tenant_deployments d JOIN tenants t ON t.id=d.tenant_uuid WHERE d.state<>'local' LIMIT 1",
        )
      ).rowCount
    )
      throw new Error(
        "Complete pending transfers and archive frozen sources before patching",
      );
    await releaseAssets(c, manifest);
    s.phase = "patching";
    await atomicJson(stateFile(c), all);
    const routes = await readRoutes(c);
    for (const r of Object.values(routes))
      if (r.port === s.route.port) r.state = "maintenance";
    await writeRoutes(c, routes);
    await stop(s);
    await backup(url(s), join(dir, `before-${manifest.id}.dump`));
    await migrate(c, manifest, url(s), dir);
    await grantRuntime(db, s.appRole, s.queueRole);
    await initializeQueue(db, { ...s, manifest }, dir);
    await db.query(
      "UPDATE tenant_deployments SET release=$1 WHERE release_line=$2",
      [manifest.id, line],
    );
    for (const kind of ["api", "worker"]) {
      const file = join(dir, kind + ".env"),
        env = parse(await readFile(file));
      env.PRODUCT_RELEASE = manifest.id;
      await writeEnv(file, env);
    }
    for (const { kind } of runtimeContainers(s))
      await command(["docker", "rm", `ib-${s.tenant}-${kind}`]);
    s.manifest = manifest;
    s.route.release = manifest.id;
    s.phase = "starting";
    await atomicJson(stateFile(c), all);
    await start(c, s);
    for (const r of Object.values(routes))
      if (r.port === s.route.port) {
        r.release = manifest.id;
        r.state = "ready";
      }
    await writeRoutes(c, routes);
    s.phase = "ready";
    await atomicJson(stateFile(c), all);
    await control.query(
      "UPDATE tenant_deployments SET release=$1 WHERE release_line=$2 AND state='dedicated'",
      [manifest.id, line],
    );
    await catalogSync(c, all);
  } finally {
    await db.end();
  }
}
async function recover(c, control, all, operation, action) {
  if (!/^[a-f0-9-]{36}$/.test(operation ?? ""))
    throw new Error("Operation UUID required");
  const dir = join(c.stateDir, "moves", operation),
    journal = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  const from = journal.from ? all[journal.from] : null,
    to = all[journal.to];
  if (
    !to ||
    to.phase !== "ready" ||
    (action === "resume" && to.manifest.id !== journal.release)
  )
    throw new Error("Restore the exact target release first");
  const source = await connect(url(from)),
    target = await connect(url(to));
  try {
    const job = (
      await source.query(
        "SELECT * FROM tenant_deployments WHERE tenant_uuid=$1 AND ($2::uuid IS NULL OR operation_id=$2)",
        [journal.tenant, action === "resume" ? operation : null],
      )
    ).rows[0];
    if (!job) throw new Error("Source checkpoint missing");
    if (action === "resume") {
      if (!["frozen", "imported", "activated", "ready"].includes(journal.phase))
        throw new Error(
          "Incomplete copy requires manual recovery; automatic recopy is forbidden",
        );
      const imported = (
        await target.query(
          "SELECT 1 FROM tenant_deployments WHERE tenant_uuid=$1 AND operation_id=$2",
          [journal.tenant, operation],
        )
      ).rowCount;
      if (!imported || !journal.stage)
        throw new Error(
          "Import incomplete; inspect the retained staging database",
        );
      await activate(c, control, source, target, to, job, journal, () =>
        atomicJson(join(dir, "state.json"), journal),
      );
    } else {
      const route = (await readRoutes(c))[journal.tenant];
      const current = Object.values(all).find(
        (s) => s.route.port === route?.port,
      );
      if (
        journal.phase !== "ready" ||
        route?.state !== "ready" ||
        !current ||
        current.phase !== "ready" ||
        current.line === from?.line
      )
        throw new Error("Verify and resume destination before archival");
      await ready(current);
      const live = await connect(url(current));
      try {
        if (
          !(
            await live.query(
              "SELECT 1 FROM tenant_deployments d JOIN tenants t ON t.id=d.tenant_uuid WHERE d.tenant_uuid=$1 AND d.state='local' AND d.release_line=$2",
              [journal.tenant, current.line],
            )
          ).rowCount
        )
          throw new Error("Destination tenant is not active");
      } finally {
        await live.end();
      }
      await pgCommand(
        "pg_restore",
        ["--list", join(journal.stageDir, "before-migration.dump")],
        { env: pgEnvironment(url(from)) },
      );
      await purgeTenant(source, journal.tenant);
      journal.sourceArchived = true;
      await atomicJson(join(dir, "state.json"), journal);
    }
  } finally {
    await source.end();
    await target.end();
  }
}
async function checkRuntime(manifest, mode) {
  if (mode !== "compact") return;
  await command([
    "docker",
    "run",
    "--rm",
    "--network",
    "none",
    "--read-only",
    manifest.image,
    "node",
    "-e",
    "require('fs').accessSync('apps/api/dist/compact.js')",
  ]);
}
export async function changeMode(c, control, all, line, value) {
  const mode = runtimeMode(value),
    s = all[line];
  if (!value || !s || !["ready", "switching-mode"].includes(s.phase))
    throw new Error("A ready line and explicit runtime mode are required");
  if (s.phase === "ready" && runtimeMode(s.runtimeMode) === mode) return;
  if (s.phase === "switching-mode" && s.targetMode !== mode)
    throw new Error("Resume the recorded mode change first");
  await checkRuntime(s.manifest, mode);
  const routes = await readRoutes(c);
  if (s.phase === "ready") {
    if (
      Object.values(routes).some(
        (r) => r.port === s.route.port && r.state !== "ready",
      )
    )
      throw new Error("Recover pending transfers before changing runtime mode");
    const db = await connect(url(s));
    try {
      if (
        (
          await db.query(
            "SELECT 1 FROM tenant_deployments WHERE state <> 'local' LIMIT 1",
          )
        ).rowCount
      )
        throw new Error(
          "Complete transfers and archive frozen sources before changing runtime mode",
        );
    } finally {
      await db.end();
    }
    s.targetMode = mode;
    s.phase = "switching-mode";
    await atomicJson(stateFile(c), all);
  }
  for (const r of Object.values(routes))
    if (r.port === s.route.port) r.state = "maintenance";
  await writeRoutes(c, routes);
  for (const { kind } of runtimeContainers(s).reverse()) {
    const name = `ib-${s.tenant}-${kind}`;
    const exists = await command(
      [
        "docker",
        "ps",
        "-a",
        "--filter",
        `name=^${name}$`,
        "--format",
        "{{.Names}}",
      ],
      { capture: true },
    );
    if (exists === name) {
      await command(["docker", "stop", name]);
      const stopped = JSON.parse(
        await command(["docker", "inspect", name], { capture: true }),
      )[0];
      if (stopped.State.ExitCode !== 0 || stopped.State.OOMKilled)
        throw new Error(
          "Runtime did not drain cleanly; inspect it before resuming the mode change",
        );
      await command(["docker", "rm", name]);
    }
  }
  s.runtimeMode = mode;
  delete s.targetMode;
  s.phase = "starting";
  await atomicJson(stateFile(c), all);
  await resumeLine(c, control, all, line);
}
async function resumeLine(c, control, all, line) {
  const s = all[line];
  if (!s || !["starting", "ready"].includes(s.phase))
    throw new Error("Migration incomplete; operator investigation required");
  if (s.phase === "ready") return await catalogSync(c, all);
  await catalog(c, s.manifest.id);
  const db = await connect(url(s));
  try {
    if (
      JSON.stringify(await history(db)) !==
      JSON.stringify(s.manifest.migrations)
    )
      throw new Error("Schema checkpoint mismatch");
    await start(c, s);
    const routes = await readRoutes(c);
    for (const r of Object.values(routes))
      if (r.port === s.route.port) {
        r.release = s.manifest.id;
        r.state = "ready";
      }
    await writeRoutes(c, routes);
    s.phase = "ready";
    await atomicJson(stateFile(c), all);
    await control.query(
      "UPDATE tenant_deployments SET release=$1 WHERE release_line=$2 AND state='dedicated'",
      [s.manifest.id, line],
    );
    await catalogSync(c, all);
  } finally {
    await db.end();
  }
}
async function cleanup(c, control, operation) {
  if (!/^[a-f0-9-]{36}$/.test(operation ?? ""))
    throw new Error("Operation UUID required");
  const dir = join(c.stateDir, "moves", operation);
  const journal = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  if (!journal.sourceArchived || journal.phase !== "ready")
    throw new Error("Verify and archive the source before staging cleanup");
  for (const parent of [dir, dir + "-rehearsal"]) {
    for (const entry of await readdir(parent, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("attempt-")) continue;
      const file = join(parent, entry.name, "stage.json");
      let stage;
      try {
        stage = JSON.parse(await readFile(file, "utf8"));
      } catch (e) {
        if (e.code === "ENOENT") continue;
        throw e;
      }
      if (
        !/^ib_stage_[a-f0-9]{32}$/.test(stage.dbName) ||
        stage.tenant !== journal.tenant
      )
        throw new Error("Unexpected staging database identity");
      // No FORCE: an unexpected live connection prevents removal. Backups remain private and intact.
      await control.query(
        `DROP DATABASE IF EXISTS ${identifier(stage.dbName)}`,
      );
    }
  }
  journal.stagingCleaned = true;
  await atomicJson(join(dir, "state.json"), journal);
}
async function main() {
  const [action, path, arg, value, label] = process.argv.slice(2);
  if (
    ![
      "create",
      "publish",
      "withdraw",
      "rehearse",
      "move",
      "patch",
      "resume",
      "archive",
      "cleanup",
      "resume-line",
      "mode",
    ].includes(action) ||
    !path
  )
    throw new Error(
      "Usage: lines.mjs create|publish|withdraw|rehearse|move|patch|resume|resume-line|mode|archive|cleanup CONFIG [arguments]",
    );
  const c = await loadConfig(path),
    control = await connect(admin());
  try {
    if (
      !(
        await control.query(
          "SELECT pg_try_advisory_lock(hashtextextended('identitybox-hosting-controller',0)) AS ok",
        )
      ).rows[0].ok
    )
      throw new Error("Another controller is active");
    const all = await lines(c);
    if (action === "mode") return await changeMode(c, control, all, arg, value);
    if (action === "resume-line") return await resumeLine(c, control, all, arg);
    if (action === "cleanup") return await cleanup(c, control, arg);
    if (action === "create")
      return await createLine(c, control, arg, Number(value), label);
    if (action === "publish" || action === "withdraw") {
      if (!all[arg] || all[arg].phase !== "ready")
        throw new Error("Line unavailable");
      all[arg].published = action === "publish";
      await atomicJson(stateFile(c), all);
      await catalogSync(c, all);
      return;
    }
    if (action === "patch") return await patch(c, control, all, arg, value);
    if (action === "resume" || action === "archive")
      return await recover(c, control, all, arg, action);
    // Requests are stored with tenant data, so no additional always-on coordinator is needed.
    await catalogSync(c, all);
    for (const from of [
      null,
      ...Object.values(all).filter((s) => s.phase === "ready"),
    ]) {
      const db = await connect(url(from));
      let job;
      try {
        job = (
          await db.query(
            "SELECT * FROM tenant_deployments WHERE state='queued' AND target_line IS NOT NULL AND ($1::uuid IS NULL OR tenant_uuid=$1) ORDER BY requested_at LIMIT 1",
            [arg ?? null],
          )
        ).rows[0];
      } finally {
        await db.end();
      }
      if (job)
        return await move(c, control, all, from, job, action === "rehearse");
    }
    throw new Error("No queued release-line request");
  } finally {
    await control.end();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
