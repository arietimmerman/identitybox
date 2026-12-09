import { workerKind } from "./runtime-mode.mjs";
// Trusted, operator-only controller. Never run inside the API or with tenant-supplied commands.
import { Client } from "pg";
import { parse } from "dotenv";
import { randomBytes } from "node:crypto";
import {
  readFile,
  writeFile,
  mkdir,
  rename,
  stat,
  open,
  appendFile,
  chown,
  chmod,
} from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export const identifier = (value) =>
  '"' + String(value).replaceAll('"', '""') + '"';
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const releasePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
export function validateRelease(value) {
  if (
    !value ||
    typeof value.id !== "string" ||
    typeof value.line !== "string" ||
    typeof value.image !== "string" ||
    !releasePattern.test(value.id) ||
    !releasePattern.test(value.line) ||
    !/^(?:[a-zA-Z0-9./:_-]+@)?sha256:[a-f0-9]{64}$/.test(value.image) ||
    !Array.isArray(value.migrations) ||
    !value.migrations.length ||
    value.migrations.some(
      (x) => typeof x !== "string" || !/^[A-Za-z0-9]+$/.test(x),
    )
  )
    throw new Error(
      "Release needs an immutable image digest, release line and migration names",
    );
  return value;
}
export async function atomicJson(path, value, gid) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  const file = await open(temp, "w", 0o600);
  try {
    await file.writeFile(JSON.stringify(value, null, 2) + "\n");
    if (gid !== undefined) {
      await file.chown(-1, gid);
      await file.chmod(0o640);
    }
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temp, path);
  const directory = await open(dirname(path), "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}
export async function command(
  argv,
  { env = process.env, output, input, capture = false } = {},
) {
  if (
    !Array.isArray(argv) ||
    !argv.length ||
    argv.some((x) => typeof x !== "string")
  )
    throw new Error("Expected an argument array");
  const child = spawn(argv[0], argv.slice(1), {
    env,
    stdio: [input ?? "ignore", output ?? "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout?.on("data", (chunk) => {
    if (capture && stdout.length < 2_000_000) stdout += chunk;
  });
  child.stderr?.on("data", (chunk) => {
    if (stderr.length < 4000) stderr += chunk;
  });
  try {
    await new Promise((ok, fail) => {
      child.on("error", fail);
      child.on("exit", (code) =>
        code === 0
          ? ok()
          : fail(
              new Error(
                `${argv[0]} failed (${code}); inspect private operator logs`,
              ),
            ),
      );
    });
  } catch (error) {
    if (process.env.HOSTING_OPERATOR_LOG)
      await appendFile(
        process.env.HOSTING_OPERATOR_LOG,
        `${new Date().toISOString()} ${argv[0]}: ${stderr}\n`,
        { mode: 0o600 },
      );
    throw error;
  }
  return stdout.trim();
}
export function pgEnvironment(url) {
  const u = new URL(url);
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
  };
}
export function databaseUrl(url, name, user, password) {
  const u = new URL(url);
  u.pathname = "/" + name;
  if (user) u.username = user;
  if (password) u.password = password;
  return u.href;
}
export async function connect(url) {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}
export async function pgCommand(program, args, options) {
  if (!process.env.HOSTING_POSTGRES_IMAGE)
    return command([program, ...args], options);
  const env = options.env ?? process.env;
  const docker = [
    "docker",
    "run",
    "--rm",
    "-i",
    "--network",
    "host",
    "--runtime",
    "runc",
  ];
  for (const key of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"])
    docker.push("--env", key);
  // File arguments are explicitly mounted read-only; no socket or host directories are mounted.
  for (const arg of args)
    if (arg.startsWith("/"))
      docker.push("--mount", `type=bind,source=${arg},target=${arg},readonly`);
  return command(
    [...docker, process.env.HOSTING_POSTGRES_IMAGE, program, ...args],
    { ...options, env },
  );
}
export async function backup(url, path, schema = false) {
  const file = await open(path, "wx", 0o600);
  try {
    await pgCommand(
      "pg_dump",
      [
        "--format=custom",
        "--no-owner",
        ...(schema ? ["--schema-only", "--schema=public"] : []),
      ],
      { env: pgEnvironment(url), output: file.fd },
    );
  } finally {
    await file.close();
  }
  await pgCommand("pg_restore", ["--list", path], { env: pgEnvironment(url) });
}
export async function grantRuntime(db, role, queueRole) {
  // Remove stale grants before applying the release's exact application ACL.
  for (const kind of ["TABLES", "SEQUENCES", "FUNCTIONS"])
    await db.query(
      `REVOKE ALL ON ALL ${kind} IN SCHEMA public FROM ${identifier(role)},${identifier(queueRole)}`,
    );
  // Mirror only the application role's explicit grants, never grant every function.
  await db.query(
    `GRANT USAGE ON SCHEMA public TO ${identifier(role)},${identifier(queueRole)}`,
  );
  for (const kind of ["relation", "function"]) {
    const sql =
      kind === "relation"
        ? `SELECT c.oid::regclass::text AS object,CASE WHEN c.relkind='S' THEN 'SEQUENCE' ELSE 'TABLE' END AS kind,a.privilege_type
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='identitybox_app')`
        : `SELECT p.oid::regprocedure::text AS object,'FUNCTION' AS kind,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='identitybox_app')`;
    for (const row of (await db.query(sql)).rows)
      await db.query(
        `GRANT ${row.privilege_type} ON ${row.kind} ${row.object} TO ${identifier(role)}`,
      );
  }
  await db.query(
    `GRANT EXECUTE ON FUNCTION public.claim_due_scheduled_tasks() TO ${identifier(queueRole)}`,
  );
  await db.query(
    `CREATE SCHEMA IF NOT EXISTS identitybox_jobs AUTHORIZATION ${identifier(queueRole)}`,
  );
}
export async function copyTenant(
  source,
  target,
  tenant,
  { merge = false, beforeCommit } = {},
) {
  // Both sessions are administrative; the destination must be an empty, matching schema.
  const tables = (
    await source.query(`SELECT c.relname,EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped) AS scoped
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY c.relname`)
  ).rows;
  const globals = {
    migrations: "true",
    history_types: "true",
    tenants: `id=${literal(tenant)}::uuid`,
    tenant_managers: `id IN (SELECT manager_id FROM public.managed_tenants WHERE tenant_id=${literal(tenant)}::uuid)`,
    system_first_user: `user_id IN (SELECT id FROM public.users WHERE tenant_id=${literal(tenant)}::uuid)`,
    public_mcp_clients: "false",
    manager_tokens: "false",
    manager_oauth: "false",
    tenant_deployments: "false",
    hosting_release_lines: "false",
  };
  for (const table of tables)
    if (!table.scoped && !(table.relname in globals))
      throw new Error(`Unreviewed global table: ${table.relname}`);
  const counts = {};
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await target.query("BEGIN");
  try {
    await target.query("SET LOCAL lock_timeout='10s'");
    if (
      merge &&
      (await target.query("SELECT 1 FROM tenants WHERE id=$1", [tenant]))
        .rowCount
    )
      throw new Error("Destination already contains this tenant");
    if (
      merge &&
      (
        await source.query(
          "SELECT 1 FROM aggregation_stage WHERE tenant_id=$1 LIMIT 1",
          [tenant],
        )
      ).rowCount
    )
      throw new Error(
        "Finish or clear retained aggregation staging before tenant import",
      );
    const keys = (
      await target.query(
        `SELECT conrelid::regclass::text AS tab,conname,condeferrable,condeferred FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND conparentid=0`,
      )
    ).rows;
    for (const key of keys)
      await target.query(
        `ALTER TABLE ${key.tab} ALTER CONSTRAINT ${identifier(key.conname)} DEFERRABLE INITIALLY DEFERRED`,
      );
    await target.query("SET CONSTRAINTS ALL DEFERRED");
    for (const table of tables)
      await target.query(
        `ALTER TABLE public.${identifier(table.relname)} DISABLE TRIGGER USER`,
      );
    for (const table of tables) {
      const name = table.relname,
        qualified = `public.${identifier(name)}`;
      const where = table.scoped
        ? `tenant_id=${literal(tenant)}::uuid`
        : globals[name];
      // Fork bookkeeping belongs to the shared control plane; existing domain history is preserved.
      if (
        name === "tenant_forks" ||
        (merge &&
          [
            "migrations",
            "hosting_release_lines",
            "tenant_deployments",
            "system_first_user",
          ].includes(name))
      )
        continue;
      const columns = (
        await source.query(
          `SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped AND attgenerated='' ORDER BY attnum`,
          [qualified],
        )
      ).rows.map((x) => identifier(x.attname));
      await source.query(
        `DECLARE tenant_copy NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS data FROM ${qualified} t WHERE ${where}`,
      );
      let count = 0;
      while (true) {
        const rows = (await source.query("FETCH 200 FROM tenant_copy")).rows;
        if (!rows.length) break;
        if (merge && ["history_types", "tenant_managers"].includes(name)) {
          const key = name === "history_types" ? "name" : "id";
          for (const row of rows) {
            const data = JSON.parse(row.data);
            const found = (
              await target.query(
                `SELECT row_to_json(t)::jsonb = $2::jsonb AS same FROM ${qualified} t WHERE ${identifier(key)}=$1`,
                [data[key], row.data],
              )
            ).rows[0];
            if (found && !found.same)
              throw new Error(`Conflicting shared reference: ${name}`);
            if (!found)
              await target.query(
                `INSERT INTO ${qualified} (${columns.join(",")}) SELECT ${columns.join(",")} FROM json_populate_record(NULL::${qualified},$1::json)`,
                [row.data],
              );
          }
        } else
          await target.query(
            `INSERT INTO ${qualified} (${columns.join(",")}) OVERRIDING SYSTEM VALUE SELECT ${columns.join(",")} FROM json_populate_recordset(NULL::${qualified},$1::json)`,
            ["[" + rows.map((x) => x.data).join(",") + "]"],
          );
        count += rows.length;
      }
      await source.query("CLOSE tenant_copy");
      const actual = (
        await target.query(
          `SELECT count(*)::text AS n FROM ${qualified} WHERE ${merge && (table.scoped || name === "tenants") ? where : "true"}`,
        )
      ).rows[0];
      if (
        !(merge && ["history_types", "tenant_managers"].includes(name)) &&
        BigInt(actual.n) !== BigInt(count)
      )
        throw new Error(`Copy count mismatch: ${name}`);
      counts[name] = count;
    }
    // Validate all deferred foreign keys before altering triggers or publishing the copy.
    await target.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const key of keys) {
      const mode = key.condeferrable
        ? `DEFERRABLE INITIALLY ${key.condeferred ? "DEFERRED" : "IMMEDIATE"}`
        : "NOT DEFERRABLE";
      await target.query(
        `ALTER TABLE ${key.tab} ALTER CONSTRAINT ${identifier(key.conname)} ${mode}`,
      );
    }
    for (const table of tables)
      await target.query(
        `ALTER TABLE public.${identifier(table.relname)} ENABLE TRIGGER USER`,
      );
    const sequences = (
      await target.query(
        `SELECT schemaname,sequencename FROM pg_sequences WHERE schemaname='public'`,
      )
    ).rows;
    for (const seq of sequences) {
      if (merge && seq.sequencename === "migrations_id_seq") continue;
      const qualified = `${identifier(seq.schemaname)}.${identifier(seq.sequencename)}`;
      const [state] = (
        await source.query(
          `SELECT last_value::text,is_called FROM ${qualified}`,
        )
      ).rows;
      if (merge) {
        const cache = (
          await target.query(
            "SELECT cache_size FROM pg_sequences WHERE schemaname=$1 AND sequencename=$2",
            [seq.schemaname, seq.sequencename],
          )
        ).rows[0];
        if (Number(cache.cache_size) !== 1)
          throw new Error("Review cached sequence before tenant import");
        const current = (
          await target.query(`SELECT last_value::text FROM ${qualified}`)
        ).rows[0];
        if (BigInt(current.last_value) > BigInt(state.last_value))
          state.last_value = current.last_value;
        // Table locks exclude concurrent inserts; never move a destination sequence backwards.
        state.is_called = true;
      }
      await target.query("SELECT setval($1::regclass,$2::bigint,$3)", [
        qualified,
        state.last_value,
        state.is_called,
      ]);
    }
    if (beforeCommit) await beforeCommit();
    await target.query("COMMIT");
    await source.query("COMMIT");
    return counts;
  } catch (error) {
    await target.query("ROLLBACK");
    await source.query("ROLLBACK");
    throw error;
  }
}
export async function initializeQueue(target, state, dir) {
  await target.query(
    `GRANT CREATE ON DATABASE ${identifier(state.dbName)} TO ${identifier(state.queueRole)}`,
  );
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
      join(dir, "worker.env"),
      state.manifest.image,
      "node",
      "-e",
      "const PgBoss=require('pg-boss');const b=new PgBoss({connectionString:process.env.WORKER_DATABASE_URL,schema:'identitybox_jobs',max:2});b.on('error',()=>{});(async()=>{try{await b.start();await b.createQueue('scheduled-task',{retryLimit:8,retryDelay:30,retryBackoff:true,expireInSeconds:3600});}finally{await b.stop();}})().catch(()=>{process.exitCode=1});",
    ]);
  } finally {
    await target.query(
      `REVOKE CREATE ON DATABASE ${identifier(state.dbName)} FROM ${identifier(state.queueRole)}`,
    );
  }
}
export async function copyScheduledJobs(source, target, tenant) {
  if (
    !(await source.query("SELECT to_regclass('identitybox_jobs.job') AS tab"))
      .rows[0].tab
  )
    return;
  if (
    (
      await source.query(
        "SELECT 1 FROM identitybox_jobs.job WHERE name='scheduled-task' AND data->>'tenant_id'=$1 AND state='active' LIMIT 1",
        [tenant],
      )
    ).rowCount
  )
    throw new Error(
      "A scheduled task is still active; inspect graceful shutdown before recovery",
    );
  if (
    (await source.query("SELECT version FROM identitybox_jobs.version")).rows[0]
      .version !==
    (await target.query("SELECT version FROM identitybox_jobs.version")).rows[0]
      .version
  )
    throw new Error(
      "Queue schema versions differ; explicit queue migration required",
    );
  // Only pending tenant-specific dispatches move; recurring global pollers are recreated by the worker.
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const rows = (
      await source.query(
        "SELECT id,row_to_json(j)::text AS data FROM identitybox_jobs.job j WHERE name='scheduled-task' AND data->>'tenant_id'=$1 AND state IN ('created','retry') AND id>$2 ORDER BY id LIMIT 100",
        [tenant, after],
      )
    ).rows;
    if (!rows.length) break;
    for (const row of rows)
      await target.query(
        "INSERT INTO identitybox_jobs.job SELECT * FROM json_populate_record(NULL::identitybox_jobs.job,$1::json)",
        [row.data],
      );
    after = rows.at(-1).id;
  }
}
export async function writeEnv(path, values) {
  // Docker env files do not interpret quotes. Parse source dotenv once, emit literal values.
  for (const value of Object.values(values))
    if (/[\r\n\0]/.test(String(value)))
      throw new Error(
        "Multiline environment values must use an encoded representation",
      );
  await writeFile(
    path,
    Object.entries(values)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
}
export const runtimeKeys = [
  "APP_ORIGIN",
  "OIDC_ENCRYPTION_KEY",
  "TRANSFORM_RUNNER_URL",
  "TRANSFORM_RUNNER_TOKEN",
  "WORKLOAD_IDENTITY_SIGNING_KEY",
  "MAIL_MAILER",
  "MAIL_FROM_ADDRESS",
  "MAIL_FROM_NAME",
  "SCALEWAY_DSN",
  "CREDENTIAL_PROVIDERS",
  "ENTRA_WORKLOAD_IDENTITIES",
  "LDAP_ALLOWED_ENDPOINTS",
  "MCP_ALLOWED_ORIGINS",
  "OIDC_ALLOW_LOCALHOST",
  "MAILER_DSN",
  "SCALEWAY_PROJECT_ID",
  "SCALEWAY_TOKEN",
  "SCALEWAY_REGION",
  "AZURE_TENANT_ID",
  "AZURE_CLIENT_ID",
  "AZURE_CLIENT_SECRET",
  "AZURE_AUTHORITY_HOST",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_REGION",
  "AWS_DEFAULT_REGION",
  "GOOGLE_CLOUD_PROJECT",
];
export async function startContainer(name, image, envFile, entry) {
  await command([
    "docker",
    "run",
    "-d",
    "--name",
    name,
    "--runtime",
    "runc",
    "--network",
    "host",
    "--user",
    "node",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--memory",
    "384m",
    "--cpus",
    "1",
    "--pids-limit",
    "128",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=32m",
    "--restart",
    "unless-stopped",
    "--stop-timeout",
    "330",
    "--log-driver",
    "local",
    "--log-opt",
    "max-size=10m",
    "--log-opt",
    "max-file=3",
    "--env-file",
    envFile,
    image,
    "node",
    entry,
  ]);
}
async function health(route, tenant) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(
        `http://127.0.0.1:${route.port}/auth/hosting/health`,
        {
          headers: { "X-Hosting-Token": route.token },
          signal: AbortSignal.timeout(2000),
        },
      );
      const data = await response.json();
      if (
        response.ok &&
        data.tenantId === tenant &&
        data.release === route.release &&
        data.deployment?.state === "local"
      )
        return;
    } catch {}
    await delay(1000);
  }
  throw new Error("Dedicated API readiness failed");
}
export async function workerHealth(state) {
  const target = await connect(
    databaseUrl(process.env.HOSTING_ADMIN_DATABASE_URL, state.dbName),
  );
  try {
    for (let attempt = 0; attempt < 30; attempt++) {
      const worker = JSON.parse(
        await command(
          ["docker", "inspect", `ib-${state.tenant}-${workerKind(state)}`],
          {
            capture: true,
          },
        ),
      )[0];
      if (!worker.State.Running)
        throw new Error("Dedicated worker is not running");
      const ready = (
        await target.query(
          "SELECT EXISTS(SELECT 1 FROM identitybox_jobs.job WHERE name='schedules' AND state='completed' AND completed_on >= $1::timestamptz) AS ready",
          [worker.State.StartedAt],
        )
      ).rows[0].ready;
      if (ready) return;
      await delay(1000);
    }
    throw new Error("Dedicated worker has not completed a schedule dispatch");
  } finally {
    await target.end();
  }
}
export async function loadConfig(path) {
  const config = JSON.parse(await readFile(path, "utf8"));
  for (const key of [
    "stateDir",
    "routesFile",
    "releasesDir",
    "runtimeEnvFile",
    "releaseCatalog",
  ])
    if (typeof config[key] !== "string" || !config[key].startsWith("/"))
      throw new Error(`Absolute ${key} required`);
  if (
    !Array.isArray(config.stopShared) ||
    !config.stopShared.length ||
    !Array.isArray(config.startShared) ||
    !config.startShared.length
  )
    throw new Error(
      "Explicit graceful shared API/worker stop/start command arrays required",
    );
  if (
    !Number.isInteger(config.portBase) ||
    config.portBase < 1024 ||
    config.portBase > 60000
  )
    throw new Error("Invalid portBase");
  if (!process.env.HOSTING_ADMIN_DATABASE_URL)
    throw new Error("HOSTING_ADMIN_DATABASE_URL required");
  await mkdir(config.stateDir, { recursive: true, mode: 0o700 });
  process.env.HOSTING_OPERATOR_LOG = join(config.stateDir, "operator.log");
  return config;
}
export async function catalog(config, release) {
  const entries = JSON.parse(await readFile(config.releaseCatalog, "utf8"));
  const manifest = validateRelease(entries.find((x) => x.id === release));
  // Never pull mutable names or run a different artifact under a familiar release ID.
  await command(["docker", "image", "inspect", manifest.image]);
  const names = JSON.parse(
    await command(
      [
        "docker",
        "run",
        "--rm",
        "--runtime",
        "runc",
        "--network",
        "none",
        "--read-only",
        manifest.image,
        "node",
        "-e",
        "console.log(JSON.stringify(require('./apps/api/dist/platform/database/migrations.registry').databaseMigrations.map(m=>m.name)))",
      ],
      { capture: true },
    ),
  );
  if (JSON.stringify(names) !== JSON.stringify(manifest.migrations))
    throw new Error("Image migrations do not match the release manifest");
  return manifest;
}
export async function releaseAssets(config, manifest) {
  const path = join(config.releasesDir, manifest.id);
  await mkdir(path, { recursive: true, mode: 0o755 });
  const marker = join(path, ".image");
  try {
    if ((await readFile(marker, "utf8")) !== manifest.image)
      throw new Error("Release ID already belongs to another image");
    return;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const name = `ib-assets-${process.pid}`;
  await command(["docker", "create", "--name", name, manifest.image]);
  try {
    await command(["docker", "cp", `${name}:/app/apps/web/dist/.`, path]);
    await writeFile(marker, manifest.image, { mode: 0o644 });
  } finally {
    await command(["docker", "rm", name]);
  }
}
export async function writeRoutes(config, routes) {
  await atomicJson(config.routesFile, routes, config.routingGid);
}
export async function readRoutes(config) {
  return JSON.parse(await readFile(config.routesFile, "utf8"));
}

export async function split(config, source, job) {
  const tenant = job.tenant_uuid;
  const manifest = await catalog(config, job.release);
  const applied = (
    await source.query(
      "SELECT name FROM public.migrations ORDER BY timestamp,id",
    )
  ).rows.map((x) => x.name);
  if (JSON.stringify(applied) !== JSON.stringify(manifest.migrations))
    throw new Error("Initial split must use the current shared schema release");
  const env = parse(await readFile(config.runtimeEnvFile));
  for (const key of [
    "GOOGLE_APPLICATION_CREDENTIALS",
    "AZURE_FEDERATED_TOKEN_FILE",
    "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AWS_SHARED_CREDENTIALS_FILE",
    "AWS_CONFIG_FILE",
  ]) {
    if (env[key])
      throw new Error(
        `File-based credential configuration ${key} requires a container-compatible provider setup before splitting`,
      );
  }
  for (const key of runtimeKeys)
    if (env[key] && /[\r\n\0]/.test(env[key]))
      throw new Error(`Encoded single-line configuration required for ${key}`);
  if (!env.APP_ORIGIN || !env.OIDC_ENCRYPTION_KEY)
    throw new Error("Source runtime configuration is incomplete");
  const routes = await readRoutes(config);
  if (routes[tenant])
    throw new Error("Existing route requires operator recovery");
  const used = new Set(Object.values(routes).map((x) => x.port));
  let port = config.portBase;
  while (used.has(port)) port++;
  if (port > 65535) throw new Error("No available tenant ports");
  const short = tenant.replaceAll("-", ""),
    dbName = `ib_${short}`,
    appRole = `ib_a_${short}`,
    queueRole = `ib_q_${short}`;
  const dir = join(config.stateDir, tenant);
  await mkdir(dir, { mode: 0o700 });
  const route = {
    state: "maintenance",
    port,
    release: manifest.id,
    token: randomBytes(32).toString("base64url"),
  };
  const appPassword = randomBytes(32).toString("base64url"),
    queuePassword = randomBytes(32).toString("base64url");
  const adminUrl = databaseUrl(process.env.HOSTING_ADMIN_DATABASE_URL, dbName);
  const state = {
    tenant,
    dbName,
    appRole,
    queueRole,
    manifest,
    route,
    phase: "prepared",
  };
  await atomicJson(join(dir, "state.json"), state);
  await releaseAssets(config, manifest);
  // The configured service manager must wait for graceful shutdown, including active connector calls.
  let target;
  try {
    for (const cmd of config.stopShared) await command(cmd);
    const [eligible] = (
      await source.query(
        "SELECT t.mode,t.lifecycle,EXISTS(SELECT 1 FROM oauth_clients c WHERE c.tenant_id=t.id AND c.public_mcp_client_id IS NOT NULL) AS public_mcp,EXISTS(SELECT 1 FROM tenant_forks f WHERE (f.tenant_id=t.id OR f.destination_id=t.id) AND f.status IN ('queued','running')) AS copying FROM tenants t WHERE t.id=$1",
        [tenant],
      )
    ).rows;
    if (
      !eligible ||
      eligible.mode !== "production" ||
      eligible.lifecycle !== "ready" ||
      eligible.public_mcp ||
      eligible.copying
    )
      throw new Error("Tenant eligibility changed; operator recovery required");
    await source.query(
      "UPDATE tenant_deployments SET state='moving',updated_at=now() WHERE tenant_uuid=$1 AND state='queued'",
      [tenant],
    );
    routes[tenant] = route;
    await writeRoutes(config, routes);
    await backup(
      process.env.HOSTING_ADMIN_DATABASE_URL,
      join(dir, "schema.dump"),
      true,
    );
    await source.query(
      `CREATE ROLE ${identifier(appRole)} LOGIN PASSWORD ${literal(appPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
    );
    await source.query(
      `CREATE ROLE ${identifier(queueRole)} LOGIN PASSWORD ${literal(queuePassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
    );
    await source.query(`CREATE DATABASE ${identifier(dbName)}`);
    await source.query(
      `REVOKE ALL ON DATABASE ${identifier(dbName)} FROM PUBLIC`,
    );
    await source.query(
      `GRANT CONNECT ON DATABASE ${identifier(dbName)} TO ${identifier(appRole)},${identifier(queueRole)}`,
    );
    const setup = await connect(adminUrl);
    try {
      await setup.query(
        'CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS "uuid-ossp"',
      );
    } finally {
      await setup.end();
    }
    const toc = await pgCommand(
      "pg_restore",
      ["--list", join(dir, "schema.dump")],
      { env: pgEnvironment(adminUrl), capture: true },
    );
    const listFile = join(dir, "schema.list");
    await writeFile(
      listFile,
      toc
        .split("\n")
        .filter((line) => !/^\d+; \d+ \d+ SCHEMA - public /.test(line))
        .join("\n"),
      { mode: 0o600 },
    );
    await pgCommand(
      "pg_restore",
      [
        "--exit-on-error",
        "--no-owner",
        "--use-list",
        listFile,
        "--dbname",
        dbName,
        join(dir, "schema.dump"),
      ],
      { env: pgEnvironment(adminUrl) },
    );
    target = await connect(adminUrl);
    const counts = await copyTenant(source, target, tenant);
    await atomicJson(join(dir, "copy-counts.json"), counts);
    await target.query(
      `INSERT INTO tenant_deployments(tenant_uuid,operation_id,state,release,brand,requested_by,tenant_name,manager_ids)
      VALUES($1,$2,'local',$3,$4,$5,$6,$7)`,
      [
        tenant,
        job.operation_id,
        job.release,
        job.brand,
        job.requested_by,
        job.tenant_name,
        job.manager_ids,
      ],
    );
    await grantRuntime(target, appRole, queueRole);
    // No migration credential, manager OAuth secret or Docker socket reaches runtime containers.
    const runtime = Object.fromEntries(
      runtimeKeys.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]),
    );
    Object.assign(runtime, {
      NODE_ENV: "production",
      DATABASE_URL: databaseUrl(adminUrl, dbName, appRole, appPassword),
      DEDICATED_TENANT_ID: tenant,
      PRODUCT_RELEASE: manifest.id,
      HOSTING_CONTROL_TOKEN: route.token,
      PORT: String(port),
      API_ERROR_LOG_FILE: "/tmp/api-errors.log",
      NODE_OPTIONS: "--max-old-space-size=256",
    });
    await writeEnv(join(dir, "api.env"), runtime);
    await writeEnv(join(dir, "worker.env"), {
      ...runtime,
      WORKER_DATABASE_URL: databaseUrl(
        adminUrl,
        dbName,
        queueRole,
        queuePassword,
      ),
    });
    await initializeQueue(target, state, dir);
    await copyScheduledJobs(source, target, tenant);
    await backup(adminUrl, join(dir, "tenant-before-activation.dump"));
    state.phase = "copied";
    await atomicJson(join(dir, "state.json"), state);
    await startContainer(
      `ib-${tenant}-api`,
      manifest.image,
      join(dir, "api.env"),
      "apps/api/dist/main.js",
    );
    await health(route, tenant);
    // Queue installation uses its own owner. The runtime never gets an administrative DB credential.
    await startContainer(
      `ib-${tenant}-worker`,
      manifest.image,
      join(dir, "worker.env"),
      "apps/api/dist/worker.js",
    );
    await workerHealth(state);
    await target.query(
      "INSERT INTO tenant_lifecycle_events(tenant_id,actor,action) VALUES($1,'system:hosting',$2)",
      [tenant, "hosting.ready:" + manifest.id],
    );
    await source.query(
      "UPDATE tenant_deployments SET state='dedicated',error=NULL,updated_at=now() WHERE tenant_uuid=$1",
      [tenant],
    );
    route.state = "ready";
    routes[tenant] = route;
    await writeRoutes(config, routes);
    state.phase = "ready";
    await atomicJson(join(dir, "state.json"), state);
  } catch (error) {
    // Never resume the source automatically after destination work might have started.
    await source.query(
      "UPDATE tenant_deployments SET state='failed',error='Deployment needs operator recovery',updated_at=now() WHERE tenant_uuid=$1",
      [tenant],
    );
    state.error = "Operator recovery required";
    await atomicJson(join(dir, "state.json"), state);
    throw error;
  } finally {
    await target?.end();
    for (const cmd of config.startShared) await command(cmd);
  }
}

async function existingContainer(name) {
  const value = await command(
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
  return value === name;
}
export async function ensureContainer(name, image, file, entry) {
  if (await existingContainer(name)) {
    const value = JSON.parse(
      await command(["docker", "inspect", name], { capture: true }),
    )[0];
    if (
      value.Config.Image !== image ||
      JSON.stringify(value.Config.Cmd) !== JSON.stringify(["node", entry])
    )
      throw new Error("Existing container belongs to another release");
    if (!value.State.Running) await command(["docker", "start", name]);
  } else await startContainer(name, image, file, entry);
}
async function finish(config, source, state, dir) {
  const { tenant, manifest, route } = state;
  await ensureContainer(
    `ib-${tenant}-api`,
    manifest.image,
    join(dir, "api.env"),
    "apps/api/dist/main.js",
  );
  await health(route, tenant);
  await ensureContainer(
    `ib-${tenant}-worker`,
    manifest.image,
    join(dir, "worker.env"),
    "apps/api/dist/worker.js",
  );
  await workerHealth(state);
  const target = await connect(
    databaseUrl(process.env.HOSTING_ADMIN_DATABASE_URL, state.dbName),
  );
  try {
    await target.query(
      "INSERT INTO tenant_lifecycle_events(tenant_id,actor,action) SELECT $1,'system:hosting',$2 WHERE NOT EXISTS(SELECT 1 FROM tenant_lifecycle_events WHERE tenant_id=$1 AND action=$2)",
      [tenant, "hosting.ready:" + manifest.id],
    );
  } finally {
    await target.end();
  }
  await source.query(
    "UPDATE tenant_deployments SET state='dedicated',release=$2,error=NULL,updated_at=now() WHERE tenant_uuid=$1",
    [tenant, manifest.id],
  );
  const routes = await readRoutes(config);
  route.state = "ready";
  routes[tenant] = route;
  await writeRoutes(config, routes);
  state.phase = "ready";
  delete state.error;
  await atomicJson(join(dir, "state.json"), state);
}
function tenantDirectory(config, tenant) {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
      tenant ?? "",
    )
  )
    throw new Error("Tenant UUID required");
  return join(config.stateDir, tenant);
}
async function resume(config, source, tenant) {
  const dir = tenantDirectory(config, tenant),
    state = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  if (!["copied", "ready"].includes(state.phase))
    throw new Error(
      "Copy or migration incomplete: inspect backups and repair before resuming; automatic recopy is forbidden",
    );
  await finish(config, source, state, dir);
}
async function upgrade(config, source, tenant, release, featureUpgrade) {
  const dir = tenantDirectory(config, tenant),
    state = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  if (state.phase !== "ready")
    throw new Error("Recover the current deployment first");
  const manifest = await catalog(config, release);
  if (state.manifest.line !== manifest.line && !featureUpgrade)
    throw new Error("A feature upgrade requires --feature-upgrade");
  if (manifest.id === state.manifest.id)
    throw new Error("Tenant already uses this release");
  if (
    manifest.migrations.length < state.manifest.migrations.length ||
    state.manifest.migrations.some((x, i) => manifest.migrations[i] !== x)
  )
    throw new Error(
      "Downgrades and divergent migration histories are not supported",
    );
  await releaseAssets(config, manifest);
  const routes = await readRoutes(config);
  routes[tenant].state = "maintenance";
  await writeRoutes(config, routes);
  state.phase = "upgrading";
  await atomicJson(join(dir, "state.json"), state);
  for (const suffix of ["worker", "api"])
    await command(["docker", "stop", `ib-${tenant}-${suffix}`]);
  const adminUrl = databaseUrl(
    process.env.HOSTING_ADMIN_DATABASE_URL,
    state.dbName,
  );
  await backup(adminUrl, join(dir, `before-${manifest.id}.dump`));
  const migrationFile = join(dir, "migration.env");
  await writeEnv(migrationFile, { ADMIN_DATABASE_URL: adminUrl });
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
      migrationFile,
      manifest.image,
      "node",
      "apps/api/dist/cli.js",
      "migrate",
    ]);
  } finally {
    await writeFile(migrationFile, "", { mode: 0o600 });
  }
  const target = await connect(adminUrl);
  try {
    await grantRuntime(target, state.appRole, state.queueRole);
    await initializeQueue(target, { ...state, manifest }, dir);
    await target.query(
      "UPDATE tenant_deployments SET release=$1,updated_at=now() WHERE tenant_uuid=$2",
      [manifest.id, tenant],
    );
  } finally {
    await target.end();
  }
  for (const suffix of ["api", "worker"]) {
    const path = join(dir, `${suffix}.env`),
      env = parse(await readFile(path));
    env.PRODUCT_RELEASE = manifest.id;
    await writeEnv(path, env);
    await command(["docker", "rm", `ib-${tenant}-${suffix}`]);
  }
  state.manifest = manifest;
  state.route.release = manifest.id;
  state.phase = "copied";
  await atomicJson(join(dir, "state.json"), state);
  await finish(config, source, state, dir);
}

async function archive(config, source, tenant) {
  const dir = tenantDirectory(config, tenant),
    state = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  if (
    state.phase !== "ready" ||
    (await readRoutes(config))[tenant]?.state !== "ready"
  )
    throw new Error("Only a healthy, routed dedicated tenant can be archived");
  await health(state.route, tenant);
  await pgCommand(
    "pg_restore",
    ["--list", join(dir, "tenant-before-activation.dump")],
    { env: pgEnvironment(process.env.HOSTING_ADMIN_DATABASE_URL) },
  );
  for (const cmd of config.stopShared) await command(cmd);
  try {
    await purgeTenant(source, tenant);
    state.sourceArchived = true;
    await atomicJson(join(dir, "state.json"), state);
  } catch (error) {
    await source.query("ROLLBACK");
    throw error;
  } finally {
    for (const cmd of config.startShared) await command(cmd);
  }
}
export async function purgeTenant(source, tenant) {
  try {
    await source.query("BEGIN");
    await source.query("SET LOCAL lock_timeout='10s'");
    const record = (
      await source.query(
        "SELECT state FROM tenant_deployments WHERE tenant_uuid=$1 FOR UPDATE",
        [tenant],
      )
    ).rows[0];
    if (record?.state !== "dedicated")
      throw new Error("Source is not fenced as dedicated");
    const tables = (
      await source.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition
      AND (c.relname='tenants' OR EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped)) ORDER BY c.relname`)
    ).rows;
    await source.query("SET CONSTRAINTS ALL DEFERRED");
    for (const table of tables)
      await source.query(
        `ALTER TABLE public.${identifier(table.relname)} DISABLE TRIGGER USER`,
      );
    // Tenant foreign keys can include non-deferrable constraints added after the baseline.
    const fks = (
      await source.query(
        "SELECT conrelid::regclass::text AS tab,conname FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND conparentid=0 AND NOT condeferrable",
      )
    ).rows;
    for (const fk of fks)
      await source.query(
        `ALTER TABLE ${fk.tab} ALTER CONSTRAINT ${identifier(fk.conname)} DEFERRABLE INITIALLY DEFERRED`,
      );
    await source.query("SET CONSTRAINTS ALL DEFERRED");
    let pending = [...tables];
    while (pending.length) {
      const remaining = [];
      for (const table of pending) {
        await source.query("SAVEPOINT archive_table");
        try {
          await source.query(
            `DELETE FROM public.${identifier(table.relname)} WHERE ${table.relname === "tenants" ? "id" : "tenant_id"}=$1`,
            [tenant],
          );
          await source.query("RELEASE SAVEPOINT archive_table");
        } catch (error) {
          await source.query("ROLLBACK TO SAVEPOINT archive_table");
          await source.query("RELEASE SAVEPOINT archive_table");
          if (error.code !== "23503") throw error;
          remaining.push(table);
        }
      }
      if (remaining.length === pending.length)
        throw new Error(
          "Source archive has unresolved foreign-key dependencies",
        );
      pending = remaining;
    }
    await source.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const table of tables)
      await source.query(
        `ALTER TABLE public.${identifier(table.relname)} ENABLE TRIGGER USER`,
      );
    for (const fk of fks)
      await source.query(
        `ALTER TABLE ${fk.tab} ALTER CONSTRAINT ${identifier(fk.conname)} NOT DEFERRABLE`,
      );
    if (
      (await source.query("SELECT to_regclass('identitybox_jobs.job') AS tab"))
        .rows[0].tab
    )
      await source.query(
        "DELETE FROM identitybox_jobs.job WHERE name='scheduled-task' AND data->>'tenant_id'=$1",
        [tenant],
      );
    await source.query("COMMIT");
  } catch (error) {
    await source.query("ROLLBACK");
    throw error;
  }
}
export async function registerRelease(config, id, line, image) {
  const digest = await command(
    ["docker", "image", "inspect", image, "--format", "{{.Id}}"],
    { capture: true },
  );
  const migrations = JSON.parse(
    await command(
      [
        "docker",
        "run",
        "--rm",
        "--runtime",
        "runc",
        "--network",
        "none",
        "--read-only",
        digest,
        "node",
        "-e",
        "console.log(JSON.stringify(require('./apps/api/dist/platform/database/migrations.registry').databaseMigrations.map(m=>m.name)))",
      ],
      { capture: true },
    ),
  );
  const value = validateRelease({ id, line, image: digest, migrations });
  let entries = [];
  try {
    entries = JSON.parse(await readFile(config.releaseCatalog, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const existing = entries.find((x) => x.id === id);
  if (existing && JSON.stringify(existing) !== JSON.stringify(value))
    throw new Error("Release IDs are immutable");
  if (!existing) entries.push(value);
  await atomicJson(config.releaseCatalog, entries);
}

async function main() {
  const [action, configPath] = process.argv.slice(2);
  if (
    !["init", "once", "resume", "upgrade", "archive", "register"].includes(
      action,
    ) ||
    !configPath
  )
    throw new Error(
      "Usage: node deploy/tenants/hosting.mjs init|once /absolute/config.json",
    );
  const config = await loadConfig(configPath);
  if (action === "register") {
    const lock = await connect(process.env.HOSTING_ADMIN_DATABASE_URL);
    try {
      if (
        !(
          await lock.query(
            "SELECT pg_try_advisory_lock(hashtextextended('identitybox-hosting-controller',0)) AS locked",
          )
        ).rows[0].locked
      )
        throw new Error("Another hosting controller is active");
      return await registerRelease(
        config,
        process.argv[4],
        process.argv[5],
        process.argv[6],
      );
    } finally {
      await lock.end();
    }
  }
  if (action === "init") {
    if (
      !Array.isArray(config.sharedDatabaseRoles) ||
      !config.sharedDatabaseRoles.length ||
      config.sharedDatabaseRoles.some((x) => !/^identitybox_[a-z_]+$/.test(x))
    )
      throw new Error(
        "sharedDatabaseRoles must explicitly list the existing shared runtime roles",
      );
    if (config.routingGid !== undefined) {
      if (!Number.isInteger(config.routingGid) || config.routingGid < 0)
        throw new Error("Invalid routingGid");
      await mkdir(dirname(config.routesFile), { recursive: true, mode: 0o750 });
      await chown(dirname(config.routesFile), -1, config.routingGid);
      await chmod(dirname(config.routesFile), 0o750);
    }
    const db = await connect(process.env.HOSTING_ADMIN_DATABASE_URL);
    try {
      const name = (await db.query("SELECT current_database() AS name")).rows[0]
        .name;
      await db.query("BEGIN");
      await db.query(
        `REVOKE CONNECT ON DATABASE ${identifier(name)} FROM PUBLIC`,
      );
      for (const role of config.sharedDatabaseRoles)
        await db.query(
          `GRANT CONNECT ON DATABASE ${identifier(name)} TO ${identifier(role)}`,
        );
      await db.query("COMMIT");
    } finally {
      await db.end();
    }
    try {
      await stat(config.routesFile);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      await writeRoutes(config, {});
    }
    await writeEnv(join(dirname(config.routesFile), "api.env"), {
      TENANT_HOSTING_ROUTES: config.routesFile,
      HOSTING_RELEASES_DIR: config.releasesDir,
    });
    return;
  }
  const source = await connect(process.env.HOSTING_ADMIN_DATABASE_URL);
  try {
    const locked = (
      await source.query(
        "SELECT pg_try_advisory_lock(hashtextextended('identitybox-hosting-controller',0)) AS locked",
      )
    ).rows[0].locked;
    if (!locked) throw new Error("Another hosting controller is active");
    const job = (
      await source.query(
        "SELECT * FROM tenant_deployments WHERE state='queued' AND target_line IS NULL ORDER BY requested_at LIMIT 1",
      )
    ).rows[0];
    if (action === "archive") await archive(config, source, process.argv[4]);
    else if (action === "resume") await resume(config, source, process.argv[4]);
    else if (action === "upgrade")
      await upgrade(
        config,
        source,
        process.argv[4],
        process.argv[5],
        process.argv.includes("--feature-upgrade"),
      );
    else if (job) {
      try {
        await split(config, source, job);
      } catch (error) {
        await source.query(
          "UPDATE tenant_deployments SET error='Preparation failed; operator review required',updated_at=now() WHERE tenant_uuid=$1 AND state='queued'",
          [job.tenant_uuid],
        );
        throw error;
      }
    }
  } finally {
    await source.end();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
