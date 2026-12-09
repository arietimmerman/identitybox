import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const result = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/security/oidc.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const { startOidc, completeOidc } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);
test('browser binds OIDC callback to tenant, state, tab and expiry and clears callback URL', async () => {
  const storage = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  };
  let redirect, clean;
  globalThis.location = { search: '', assign: (url) => (redirect = url) };
  globalThis.history = { replaceState: (_state, _title, url) => (clean = url) };
  const calls = [];
  const request = async (...args) => {
    calls.push(args);
    return args[0].endsWith('/complete')
      ? { token: 'session' }
      : { state: 'state', browserSecret: 'browser', authorizationUrl: 'https://issuer/authorize' };
  };
  await startOidc(request, 'tenant', 'provider', true);
  assert.equal(calls[0][0], 'auth/oidc/provider/link');
  assert.equal(redirect, 'https://issuer/authorize');
  location.search = '?state=state&code=code&iss=https%3A%2F%2Fissuer';
  assert.deepEqual(await completeOidc(request, 'tenant'), { token: 'session' });
  assert.equal(clean, '/tenant/login');
  assert.deepEqual(calls[1], [
    'auth/oidc/provider/complete',
    { state: 'state', browserSecret: 'browser', code: 'code', iss: 'https://issuer' },
  ]);
  await assert.rejects(completeOidc(request, 'tenant'), /not started/);
  await startOidc(request, 'tenant', 'provider');
  await assert.rejects(completeOidc(request, 'other-tenant'), /not started/);
  location.search = '?state=wrong&code=code';
  await assert.rejects(completeOidc(request, 'tenant'), /does not match/);
  await startOidc(request, 'tenant', 'provider');
  const flow = JSON.parse(storage.get('identitybox.oidc.tenant'));
  storage.set(
    'identitybox.oidc.tenant',
    JSON.stringify({ ...flow, createdAt: Date.now() - 600001 }),
  );
  location.search = '?state=state&code=code';
  await assert.rejects(completeOidc(request, 'tenant'), /expired/);
  await startOidc(request, 'tenant', 'provider');
  location.search = '?state=state&error=access_denied';
  await completeOidc(request, 'tenant');
  assert.equal(calls.at(-1)[1].error, 'access_denied');
});
