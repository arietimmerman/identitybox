import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const stopOnly = process.argv.includes('--stop');
const dryRun = process.argv.includes('--dry-run');
const graceMs = 310_000; // Workers may take five minutes to finish an active job.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} ${args.join(' ')} failed (${result.status})`);
  return result.stdout;
}
function processInfo(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ');
    return {
      pid, parent: Number(stat[1]), state: stat[0], started: stat[19],
      cwd: readlinkSync(`/proc/${pid}/cwd`),
      executable: readlinkSync(`/proc/${pid}/exe`),
      args: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim(),
    };
  } catch (error) {
    if (['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) return null;
    throw error;
  }
}
function developmentProcesses() {
  const processes = readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(name => processInfo(Number(name))).filter(Boolean);
  const protectedIds = new Set([process.pid]);
  let ancestor = processes.find(p => p.pid === process.ppid);
  while (ancestor && !protectedIds.has(ancestor.pid)) {
    protectedIds.add(ancestor.pid);
    ancestor = processes.find(p => p.pid === ancestor.parent);
  }
  const selected = new Set(processes.filter(p =>
    !protectedIds.has(p.pid) && (p.cwd === root || p.cwd.startsWith(root + sep)) &&
    /\/node(?:js)?$/.test(p.executable) && (
      /^npm (?:run )?(?:dev|dev:all|dev:services|worker:dev)(?:\s|$)/.test(p.args) ||
      /(?:^|[ /])(?:vite|ts-node-dev|concurrently|eleventy)(?:[ /]|$)/.test(p.args) ||
      (p.cwd === resolve(root, 'marketing') && /(?:^| )server\.mjs(?: |$)/.test(p.args))
    )
  ).map(p => p.pid));
  // Include children before terminating supervisors, so detached watcher children
  // cannot survive a restart. Never signal this command or its launching terminal.
  let previous;
  do {
    previous = selected.size;
    for (const p of processes) if (selected.has(p.parent) && !protectedIds.has(p.pid)) selected.add(p.pid);
  } while (selected.size !== previous);
  return processes.filter(p => selected.has(p.pid));
}
function alive(original) {
  const current = processInfo(original.pid);
  return current && current.started === original.started && current.state !== 'Z';
}
async function stop() {
  if (process.platform !== 'linux') throw new Error('Restart supports Linux/WSL development workspaces (requires /proc).');
  // Check Docker first, so a permissions error does not leave half the stack stopped.
  const names = command('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n');
  const local = developmentProcesses();
  const containers = [];
  for (const name of ['identitybox-worker-dev', 'identitybox-api-dev', 'identitybox-web-dev']) {
    if (!names.includes(name)) continue;
    const [container] = JSON.parse(command('docker', ['inspect', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
    if (container.Mounts.some(mount => mount.Type === 'bind' && mount.Source === root)) containers.push(name);
  }
  console.log(`${dryRun ? 'Would stop' : 'Stopping'} ${local.length} workspace processes and ${containers.length} development containers; database volumes are preserved.`);
  if (dryRun) {
    console.log('Process IDs:', local.map(p => p.pid).join(', ') || 'none');
    console.log('Containers:', containers.join(', ') || 'none');
    console.log('Then stop Compose transform-runner and postgres; start runner, database, migrations, API, frontend, worker and marketing watcher.');
    return;
  }
  for (const p of local) {
    if (!alive(p)) continue;
    try { process.kill(p.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  const deadline = Date.now() + graceMs;
  while (local.some(alive)) {
    if (Date.now() >= deadline) throw new Error('Development processes did not stop within 310 seconds; restart aborted.');
    await sleep(250);
  }
  if (containers.length) command('docker', ['stop', '--time', '310', ...containers]);
  command('docker', ['compose', '-f', 'compose.transforms.yaml', 'stop'], {
    // Compose interpolates required variables even for stop. This value is never
    // used to start a service or written to the workspace configuration.
    env: { ...process.env, TRANSFORM_RUNNER_TOKEN: process.env.TRANSFORM_RUNNER_TOKEN || 'stop-only' },
  });
  command('docker', ['compose', 'stop', 'postgres']);
}
async function start() {
  const child = spawn('npm', ['run', 'dev:all'], { cwd: root, stdio: 'inherit', detached: true });
  const forward = signal => { try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; } };
  const interrupt = () => forward('SIGINT'), terminate = () => forward('SIGTERM');
  process.on('SIGINT', interrupt); process.on('SIGTERM', terminate);
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); resolve(); });
    });
  } finally { process.off('SIGINT', interrupt); process.off('SIGTERM', terminate); }
}
try {
  await stop();
  if (!stopOnly && !dryRun) await start();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
