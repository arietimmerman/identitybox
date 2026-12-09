import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { sandboxArgs, executeSandbox, reapSandboxes, REAP_AFTER_MS, MAX_BYTES } from '../supervisor.mjs';

function harness(run, cleanupError = false) {
  const commands = [];
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => { child.killed = true; };
  return { child, commands, transport: {
    docker:async args => { commands.push(args); if (cleanupError && args[0] === 'rm') throw new Error(); return {stdout:''}; },
    spawn:() => { setImmediate(() => run(child)); return child; },
  }};
}
test('sandbox policy always uses gVisor and denies network, privileges and host mounts', () => {
  const args = sandboxArgs('test','sha256:fixed');
  for (const required of ['--runtime=runsc','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges:true','--memory=128m','--memory-swap=128m','--cpus=1','--pids-limit=32','--log-driver=none']) assert.ok(args.includes(required),required);
  assert.ok(!args.some(arg => arg.includes('docker.sock') || arg.startsWith('--privileged') || arg.startsWith('--volume')));
});
test('successful execution handles UTF-8 chunks and always removes its container', async () => {
  const h = harness(child => {
    child.stdout.write('READY\n');
    child.stdin.on('finish', () => {
      const output = Buffer.from(JSON.stringify({mapped:{label:'日本語'},steps:[],runtime:'identitybox-js-v1'}));
      for (const byte of output) child.stdout.write(Buffer.from([byte]));
      child.emit('close',0);
    });
  });
  const result = await executeSandbox([], 'image',h.transport);
  assert.equal(result.mapped.label,'日本語');
  assert.equal(h.commands.at(-1)[0],'rm'); assert.ok(h.child.killed);
});
test('infinite execution is terminated externally after two seconds and container is removed', async () => {
  const h = harness(child => child.stdout.write('READY\n'));
  const start = performance.now();
  await assert.rejects(executeSandbox([], 'image',h.transport), /TIMEOUT/);
  const elapsed = performance.now() - start;
  assert.ok(elapsed >= 1900 && elapsed < 4000, `sandbox timeout took ${elapsed}ms`);
  assert.deepEqual(h.commands.at(-1).slice(0,2),['rm','-f']);
});
test('batch mode delivers records and its execution mode to the sandbox stdin', async () => {
  const records = [{id:'a',rules:[]},{id:'b',rules:[]}];
  let payload = '';
  const h = harness(child => {
    child.stdin.on('data', chunk => { payload += chunk; });
    child.stdin.on('finish', () => {
      child.stdout.write(JSON.stringify({mapped:{a:{},b:{}},steps:[],runtime:'identitybox-js-v1'})); child.emit('close',0);
    });
    child.stdout.write('READY\n');
  });
  await executeSandbox(records,'image',h.transport,true);
  assert.deepEqual(JSON.parse(payload),{batch:true,records});
});
test('output flooding stops execution and cleanup failure takes precedence', async () => {
  const h = harness(child => { child.stdout.write('READY\n'); child.stdout.write('x'.repeat(MAX_BYTES + 1)); });
  await assert.rejects(executeSandbox([], 'image',h.transport), /OUTPUT_LIMIT/);
  const broken = harness(child => { child.stdout.write('READY\n'); child.emit('close',1); },true);
  await assert.rejects(executeSandbox([], 'image',broken.transport), /CLEANUP_FAILED/);
});
test('malformed output and failure during container creation still trigger removal', async () => {
  const h = harness(child => { child.stdout.write('READY\nnot json'); child.emit('close',0); });
  await assert.rejects(executeSandbox([], 'image',h.transport), /INVALID_OUTPUT/);
  const calls = [];
  await assert.rejects(executeSandbox([], 'image', { docker:async args => { calls.push(args[0]); if (args[0] === 'create') throw new Error('create failed'); }, spawn:() => { throw new Error('unexpected'); } }), /create failed/);
  assert.deepEqual(calls,['create','rm']);
});
test('reaper allows the full batch deadline and only removes abandoned sandboxes', async () => {
  const now = Date.now(), removed = [];
  await reapSandboxes(false, async args => {
    if (args[0] === 'ps') return {stdout:'aaa\nbbb\n'};
    if (args[0] === 'inspect') return {stdout:`/identitybox-transform-${args.at(-1)} ${new Date(now - (args.at(-1) === 'aaa' ? 20000 : REAP_AFTER_MS + 1000)).toISOString()}`};
    removed.push(args.at(-1)); return {stdout:''};
  }, now);
  assert.deepEqual(removed,['bbb']);
});
test('reaper never removes a locally active sandbox, even during a full scan', async () => {
  let finish;
  const h = harness(child => {
    child.stdout.write('READY\n');
    finish = () => { child.stdout.write(JSON.stringify({mapped:{},steps:[],runtime:'identitybox-js-v1'})); child.emit('close',0); };
  });
  const running = executeSandbox([], 'image',h.transport);
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  const name = h.commands[0][h.commands[0].indexOf('--name') + 1];
  try {
    await reapSandboxes(true, async args => {
      if (args[0] === 'ps') return {stdout:'aaa\n'};
      if (args[0] === 'inspect') return {stdout:`/${name} 2000-01-01T00:00:00Z`};
      assert.fail('Active sandbox must not be removed');
    });
  } finally { finish(); await running; }
});
