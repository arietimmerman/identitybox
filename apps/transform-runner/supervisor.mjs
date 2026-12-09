import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
const exec = promisify(execFile);
export const MAX_BYTES = 256 * 1024;
export const EXECUTION_MS = 2000;
export const BATCH_EXECUTION_MS = 25000;
export const STARTUP_MS = 5000;
export const REAP_AFTER_MS = STARTUP_MS * 3 + BATCH_EXECUTION_MS;
const activeSandboxes = new Set();
const dockerEnv = { ...process.env, GOMAXPROCS: '2' };
export function sandboxArgs(name, image) {
  return ['create', '--name', name, '--label', 'identitybox.transform=1', '--interactive',
    '--runtime=runsc', '--network=none', '--read-only', '--user=65534:65534',
    '--cap-drop=ALL', '--security-opt=no-new-privileges:true', '--memory=128m',
    '--memory-swap=128m', '--cpus=1', '--pids-limit=32', '--ulimit=nofile=64:64',
    '--tmpfs=/tmp:rw,noexec,nosuid,size=8m', '--log-driver=none', '--restart=no',
    image];
}
async function docker(args) { return exec('docker', args, { timeout: STARTUP_MS, maxBuffer: MAX_BYTES, env: dockerEnv }); }
export async function checkRuntime(image) {
  const { stdout } = await docker(['info', '--format', '{{json .}}']);
  const info = JSON.parse(stdout);
  if (!info.Runtimes?.runsc || !info.MemoryLimit || !info.PidsLimit || !info.SwapLimit) throw new Error('gVisor runsc and memory, swap and PID limits are required');
  const inspected = await docker(['image', 'inspect', '--format', '{{.Id}}', image]);
  const id = inspected.stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error('Sandbox image must resolve to an immutable image ID');
  return id;
}
export async function reapSandboxes(all = false, runDocker = docker, now = Date.now()) {
  // Runner hosts are dedicated; this label is reserved for this service.
  const { stdout } = await runDocker(['ps', '-aq', '--filter', 'label=identitybox.transform=1']);
  for (const id of stdout.trim().split('\n').filter(Boolean)) {
    if (!/^[a-f0-9]+$/.test(id)) throw new Error('Invalid container ID');
    try {
      const result = await runDocker(['inspect', '--format', '{{.Name}} {{.Created}}', id]);
      const [name, created] = result.stdout.trim().split(/\s+/);
      if (activeSandboxes.has(name.replace(/^\//, ''))) continue;
      if (all || now - Date.parse(created) > REAP_AFTER_MS) await runDocker(['rm', '-f', id]);
    } catch (error) {
      // A concurrently completed job can disappear between listing and inspection.
      if (!/No such (object|container)/i.test(error.stderr ?? '')) throw error;
    }
  }
}
export async function executeSandbox(rules, image, transport = { docker, spawn }, batch = false) {
  const name = 'identitybox-transform-' + randomUUID();
  const payload = JSON.stringify(batch ? { batch:true, records:rules } : { rules });
  if (Buffer.byteLength(payload) > MAX_BYTES) throw new Error('INPUT_LIMIT');
  let child;
  activeSandboxes.add(name);
  try {
    await transport.docker(sandboxArgs(name, image));
    return await new Promise((resolve, reject) => {
      let ready = false, output = '', bytes = 0, finished = false;
      let timer = setTimeout(() => finish(new Error('STARTUP_TIMEOUT')), STARTUP_MS);
      function finish(error, result) {
        if (finished) return;
        finished = true; clearTimeout(timer);
        if (error) { child?.kill('SIGKILL'); reject(error); } else resolve(result);
      }
      child = transport.spawn('docker', ['start', '--attach', '--interactive', name], { stdio: ['pipe','pipe','pipe'], env: dockerEnv });
      child.on('error', () => finish(new Error('RUNNER_UNAVAILABLE')));
      child.stdin.on('error', () => finish(new Error('TRANSFORM_FAILED')));
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > MAX_BYTES + 6) return finish(new Error('OUTPUT_LIMIT'));
        output += chunk.toString('utf8');
        if (!ready && output.includes('\n')) {
          if (!output.startsWith('READY\n')) return finish(new Error('INVALID_PROTOCOL'));
          ready = true; output = output.slice(6); clearTimeout(timer);
          timer = setTimeout(() => finish(new Error('TIMEOUT')), batch ? BATCH_EXECUTION_MS : EXECUTION_MS);
          child.stdin.end(payload);
        }
      });
      // Discard guest stderr and cap it too; never persist arbitrary user logs.
      child.stderr.on('data', chunk => { bytes += chunk.length; if (bytes > MAX_BYTES + 6) finish(new Error('OUTPUT_LIMIT')); });
      child.on('close', code => {
        if (!ready || code !== 0) return finish(new Error('TRANSFORM_FAILED'));
        try {
          const result = JSON.parse(output);
          if (result.error) {
            const error = new Error(['TIMEOUT','TRANSFORM_FAILED','OUTPUT_LIMIT'].includes(result.error) ? result.error : 'TRANSFORM_FAILED');
            error.step = /^Mapping [A-Za-z][A-Za-z0-9_]{0,119}, step [0-9]+:/.exec(result.message ?? '')?.[0];
            return finish(error);
          }
          if (!result.mapped || !Array.isArray(result.steps) || result.runtime !== 'identitybox-js-v1') throw new Error();
          finish(null, result);
        } catch { finish(new Error('INVALID_OUTPUT')); }
      });
    });
  } finally {
    child?.kill('SIGKILL');
    // Killing the CLI alone does not kill the container. Always remove the sandbox.
    try { await transport.docker(['rm', '-f', name]); }
    catch (error) { if (!/No such (object|container)/i.test(error.stderr ?? '')) throw new Error('CLEANUP_FAILED'); }
    finally { activeSandboxes.delete(name); }
  }
}
