import { createServer } from 'node:http';
import { timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { checkRuntime, executeSandbox, reapSandboxes, MAX_BYTES } from './supervisor.mjs';
import { validatePrepared, validateRules, boundedJson } from '../api/src/platform/transforms/core.ts';

export function createRunner({ token, image, execute = executeSandbox, reap = reapSandboxes, maxConcurrent = Number(process.env.TRANSFORM_MAX_CONCURRENT ?? 8) }) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 8) throw new Error('TRANSFORM_MAX_CONCURRENT must be an integer from 1 to 8');
  if (!token || token.length < 32) throw new Error('TRANSFORM_RUNNER_TOKEN must contain at least 32 characters');
  let healthy = true, active = 0;
  let maintaining = false;
  function markUnhealthy(error) {
    healthy = false;
    // Docker errors may contain arbitrary stderr; log only bounded diagnostic metadata.
    console.error(JSON.stringify({ event:'transform.maintenance.failed', code: typeof error?.code === 'string' ? error.code : undefined, timedOut: Boolean(error?.killed), reason: error?.message === 'CLEANUP_FAILED' ? 'cleanup' : 'maintenance' }));
  }
  async function maintain() {
    if (maintaining) return;
    maintaining = true;
    try {
      if (!healthy) {
        // Fail closed until in-flight jobs finish and every leftover sandbox is removed.
        if (active) return;
        await reap(true);
        healthy = true;
        console.info(JSON.stringify({ event:'transform.maintenance.recovered' }));
      } else await reap(false);
    } catch (error) { markUnhealthy(error); }
    finally { maintaining = false; }
  }
  const tenants = new Map();
  function send(res, status, value) { res.writeHead(status, { 'Content-Type':'application/json' }); res.end(JSON.stringify(value)); }
  const server = createServer(async (req, res) => {
    const auth = Buffer.from(req.headers.authorization ?? '');
    const expected = Buffer.from('Bearer ' + token);
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) { send(res,401,{ error:'UNAUTHORIZED' }); req.resume(); return; }
    if (req.url === '/health' && req.method === 'GET') return send(res,healthy ? 200 : 503,{ healthy, runtime:'identitybox-js-v1' });
    if (req.url !== '/execute' || req.method !== 'POST') { send(res,404,{ error:'NOT_FOUND' }); req.resume(); return; }
    if (!healthy) { send(res,503,{ error:'RUNNER_UNAVAILABLE' }); req.resume(); return; }
    let bytes = 0, data = '';
    req.setEncoding('utf8');
    try {
      for await (const chunk of req) { bytes += Buffer.byteLength(chunk); if (bytes > MAX_BYTES) { send(res,413,{ error:'INPUT_LIMIT' }); req.destroy(); return; } data += chunk.toString('utf8'); }
      const body = JSON.parse(data);
      if (!body || typeof body.tenantId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.tenantId) || (body.batch !== undefined && typeof body.batch !== 'boolean')) return send(res,400,{ error:'INVALID_INPUT' });
      // Validate before reserving capacity or launching a disposable container.
      // Invalid requests must not leak slots or consume a tenant's execution quota.
      if (body.batch) {
        if (!Array.isArray(body.records) || !body.records.length || body.records.length > 100 || !body.records.every(record => record && typeof record.id === 'string' && record.id.length > 0 && record.id.length <= 200 && !['__proto__','prototype','constructor'].includes(record.id) && Array.isArray(record.rules)) || new Set(body.records.map(record => record.id)).size !== body.records.length) return send(res,400,{ error:'INVALID_INPUT' });
        for (const record of body.records) validatePrepared(record.rules);
        boundedJson(body.records);
      } else validatePrepared(body.rules);
      const now = Date.now();
      for (const [key,value] of tenants) if (!value.active && now - value.since > 60000) tenants.delete(key);
      let tenant = tenants.get(body.tenantId);
      if (!tenant) {
        if (tenants.size >= 10000) return send(res,429,{ error:'RUNNER_BUSY' });
        tenant = { active:0, count:0, since:now }; tenants.set(body.tenantId,tenant);
      }
      if (now - tenant.since >= 60000) { tenant.count = 0; tenant.since = now; }
      // No execution queue: callers receive a bounded, retryable 429 immediately.
      if (active >= maxConcurrent || tenant.active >= 2 || tenant.count >= 30) return send(res,429,{ error:'RUNNER_BUSY' });
      const started = Date.now();
      const scriptHashes = [...new Set((body.batch ? body.records.flatMap(record => record.rules) : body.rules).flatMap(rule => rule.transforms.filter(step => step.op === 'javascript').map(step => createHash('sha256').update(step.code).digest('hex'))))];
      active++; tenant.active++; tenant.count++;
      let outcome = 'SUCCESS';
      try {
        const result = await execute(body.batch ? body.records : body.rules, image, undefined, Boolean(body.batch));
        send(res,200,{ ...result, image, durationMs:Date.now() - started });
      } catch (error) {
        outcome = ['TIMEOUT','STARTUP_TIMEOUT','OUTPUT_LIMIT','INPUT_LIMIT','TRANSFORM_FAILED','INVALID_OUTPUT','CLEANUP_FAILED'].includes(error.message) ? error.message : 'RUNNER_UNAVAILABLE';
        if (outcome === 'CLEANUP_FAILED') markUnhealthy(error);
        send(res,outcome === 'TIMEOUT' ? 408 : outcome === 'TRANSFORM_FAILED' || outcome === 'OUTPUT_LIMIT' ? 422 : 503,{ error:outcome, step:typeof error.step === 'string' ? error.step : undefined });
      } finally {
        active--; tenant.active--;
        console.info(JSON.stringify({ event:'transform.execution', tenantId:body.tenantId, requestId:typeof body.requestId === 'string' && /^[a-f0-9-]{36}$/i.test(body.requestId) ? body.requestId : undefined, scriptHashes, recordCount:body.batch ? body.records.length : 1, runtime:'identitybox-js-v1', image, outcome, durationMs:Date.now() - started }));
      }
    } catch { if (!res.headersSent) send(res,400,{ error:'INVALID_INPUT' }); }
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000; server.maxConnections = 64;
  return { server, markUnhealthy, maintain };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const image = await checkRuntime(process.env.TRANSFORM_SANDBOX_IMAGE ?? 'identitybox-transform-sandbox:1');
  await reapSandboxes(true);
  const { server, maintain } = createRunner({ token:process.env.TRANSFORM_RUNNER_TOKEN, image });
  const reaper = setInterval(() => { void maintain(); }, 10000); reaper.unref();
  server.listen(Number(process.env.PORT ?? 4010), process.env.HOST ?? '127.0.0.1');
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { clearInterval(reaper); server.close(); });
}
