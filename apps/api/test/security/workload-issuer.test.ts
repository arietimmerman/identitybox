import { EntraConnector } from '../../src/modules/applications/connectors/definitions/entra/connector';
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tenantRuntime } from '../../src/platform/database/tenant-runtime';
import { workloadAssertion } from '../../src/modules/applications/connectors/definitions/entra/workload-identity';
import { workloadDiscovery, workloadJwks } from '../../src/platform/security/workload-issuer';
import {
  workloadAudience,
  workloadSubject,
} from '../../src/modules/applications/connectors/definitions/entra/federation-contract';
import { WorkloadIdentityController } from '../../src/interfaces/http/workload-identity.controller';
import { EntraFederationOperations } from '../../src/modules/applications/connectors/definitions/entra/federation.operations';

const tenant = '11111111-1111-1111-1111-111111111111';
const directory = '22222222-2222-2222-2222-222222222222';
const client = '33333333-3333-3333-3333-333333333333';

test('deployment provisions a stable key; discovery verifies tenant-bound short-lived assertions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'identitybox-issuer-'));
  const path = join(dir, 'secrets.json');
  const script = resolve(__dirname, '../../../../deploy/scaleway/ensure-workload-key.cjs');
  const previousKey = process.env.WORKLOAD_IDENTITY_SIGNING_KEY;
  const previousOrigin = process.env.APP_ORIGIN;
  try {
    await writeFile(path, JSON.stringify({ encryption: 'preserved', app: 'existing-password' }), {
      mode: 0o600,
    });
    assert.equal(
      execFileSync(process.execPath, [script, path], { encoding: 'utf8' }).trim(),
      'created',
    );
    const content = await readFile(path, 'utf8');
    assert.equal(
      execFileSync(process.execPath, [script, path], { encoding: 'utf8' }).trim(),
      'unchanged',
    );
    assert.equal(await readFile(path, 'utf8'), content);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    const secrets = JSON.parse(content);
    assert.equal(secrets.encryption, 'preserved');
    assert.equal(secrets.app, 'existing-password');
    process.env.WORKLOAD_IDENTITY_SIGNING_KEY = secrets.workload_signing_key;
    process.env.APP_ORIGIN = 'https://identitybox.example';
    const metadata = workloadDiscovery();
    assert.equal(metadata.issuer, 'https://identitybox.example/auth/workload');
    assert.equal(metadata.jwks_uri, metadata.issuer + '/jwks');
    const jwks = workloadJwks();
    assert.equal(jwks.keys.length, 1);
    assert.ok(!JSON.stringify(jwks).includes('"d":'));
    const controller = new WorkloadIdentityController();
    assert.deepEqual(controller.discovery(), metadata);
    assert.deepEqual(controller.jwks(), jwks);
    @Module({ controllers: [WorkloadIdentityController] })
    class TestModule {}
    const app = await NestFactory.create(TestModule, { logger: false });
    try {
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const response = await fetch(`${base}/auth/workload/.well-known/openid-configuration`, {
        headers: { Host: 'untrusted.example' },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), metadata);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
      const keys = await fetch(`${base}/auth/workload/jwks`);
      assert.equal(keys.status, 200);
      assert.deepEqual(await keys.json(), jwks);
      assert.equal((await fetch(`${base}/auth/workload/token`, { method: 'POST' })).status, 404);
    } finally {
      await app.close();
    }
    const info = new EntraFederationOperations().federation(tenant);
    assert.equal(info.issuer, metadata.issuer);
    assert.equal(info.tenant, tenant);
    const assertion = await tenantRuntime.run({ tenantId: tenant, mode: 'production' }, () =>
      workloadAssertion(tenant, 'identitybox', directory, client),
    );
    const [headerPart, payloadPart, signature] = assertion.split('.');
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString());
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString());
    assert.equal(header.alg, 'RS256');
    assert.equal(header.kid, jwks.keys[0].kid);
    assert.ok(
      verify(
        'RSA-SHA256',
        Buffer.from(`${headerPart}.${payloadPart}`),
        createPublicKey({ key: jwks.keys[0], format: 'jwk' }),
        Buffer.from(signature, 'base64url'),
      ),
    );
    assert.equal(payload.iss, metadata.issuer);
    assert.equal(payload.sub, workloadSubject(tenant, directory, client));
    assert.equal(payload.aud, workloadAudience);
    assert.equal(payload.exp - payload.iat, 300);
    let exchanged = false;
    await tenantRuntime.run({ tenantId: tenant, mode: 'production' }, async () => {
      const connector = new EntraConnector(
        {
          directoryId: directory,
          clientId: client,
          userProperties: [],
          groupProperties: [],
          workloadIdentity: 'identitybox',
        },
        {
          tenant,
          actor: 'actor',
          secret: '',
          transport: async (input, init) => {
            if (String(input).includes('/token')) {
              const parameters = new URLSearchParams(String(init?.body));
              assert.equal(parameters.has('client_secret'), false);
              const token = parameters.get('client_assertion')!;
              const parts = token.split('.');
              assert.ok(
                verify(
                  'RSA-SHA256',
                  Buffer.from(parts.slice(0, 2).join('.')),
                  createPublicKey({ key: jwks.keys[0], format: 'jwk' }),
                  Buffer.from(parts[2], 'base64url'),
                ),
              );
              assert.equal(
                JSON.parse(Buffer.from(parts[1], 'base64url').toString()).sub,
                payload.sub,
              );
              exchanged = true;
              return Response.json({ access_token: 'graph-token' });
            }
            assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer graph-token');
            return Response.json({ value: [] });
          },
        },
      );
      assert.deepEqual(await connector.sampleAccounts(), []);
    });
    assert.equal(exchanged, true);

    const other = '44444444-4444-4444-4444-444444444444';
    const otherAssertion = await tenantRuntime.run({ tenantId: other, mode: 'production' }, () =>
      workloadAssertion(other, 'identitybox', directory, client),
    );
    const otherPayload = JSON.parse(
      Buffer.from(otherAssertion.split('.')[1], 'base64url').toString(),
    );
    assert.notEqual(payload.sub, otherPayload.sub);
    assert.notEqual(payload.jti, otherPayload.jti);
    await assert.rejects(
      workloadAssertion(tenant, 'identitybox', directory, client),
      /sandbox policy/,
    );
    await tenantRuntime.run({ tenantId: tenant, mode: 'sandbox' }, async () => {
      await assert.rejects(
        workloadAssertion(tenant, 'identitybox', directory, client),
        /sandbox policy/,
      );
    });
    process.env.APP_ORIGIN = 'http://insecure.example';
    assert.throws(workloadDiscovery, /not configured/);
    process.env.APP_ORIGIN = 'https://identitybox.example';
    process.env.WORKLOAD_IDENTITY_SIGNING_KEY = 'invalid';
    assert.throws(workloadJwks, /not configured/);
  } finally {
    if (previousKey === undefined) delete process.env.WORKLOAD_IDENTITY_SIGNING_KEY;
    else process.env.WORKLOAD_IDENTITY_SIGNING_KEY = previousKey;
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
    await rm(dir, { recursive: true, force: true });
  }
});
