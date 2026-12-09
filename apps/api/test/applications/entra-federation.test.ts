import {
  entraConfiguration,
  entraSettings,
} from '../../src/modules/applications/connectors/definitions/entra/web-configuration';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EntraConnector } from '../../src/modules/applications/connectors/definitions/entra/connector';
import { workloadAssertion } from '../../src/modules/applications/connectors/definitions/entra/workload-identity';
import { tenantRuntime } from '../../src/platform/database/tenant-runtime';

test('Entra federation exchanges rotating assertions, isolates tenants and never falls back to secrets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'entra-federation-'));
  const previous = process.env.ENTRA_WORKLOAD_IDENTITIES;
  const config = {
    directoryId: '11111111-1111-1111-1111-111111111111',
    clientId: '22222222-2222-2222-2222-222222222222',
    userProperties: [],
    groupProperties: [],
    workloadIdentity: 'production',
  };
  const tokenFile = join(dir, 'token');
  try {
    process.env.ENTRA_WORKLOAD_IDENTITIES = JSON.stringify({
      production: {
        tenantId: 'tenant',
        directoryId: config.directoryId,
        clientId: config.clientId,
        tokenFile,
      },
    });
    assert.equal(entraSettings(entraConfiguration(config)).workloadIdentity, 'production');
    const assertions: string[] = [];
    const connector = (tenant: string, custom = false) =>
      new EntraConnector(
        custom
          ? {
              ...config,
              operations: {
                disable: { enabled: true, method: 'PATCH', path: 'users/{externalId}' },
              },
            }
          : config,
        {
          tenant,
          actor: 'actor',
          secret: '',
          transport: async (input, init) => {
            if (String(input).includes('/token')) {
              const params = new URLSearchParams(String(init?.body));
              assert.equal(params.has('client_secret'), false);
              assert.equal(
                params.get('client_assertion_type'),
                'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
              );
              assertions.push(params.get('client_assertion')!);
              return Response.json({ access_token: 'access' });
            }
            if (init?.method === 'PATCH') return new Response(null, { status: 204 });
            if (String(input).includes('/users/')) return Response.json({ id: 'user' });
            return Response.json({ value: [] });
          },
        },
      );
    assert.equal(connector('tenant').requiresCredential, false);
    await tenantRuntime.run({ tenantId: 'tenant', mode: 'production' }, async () => {
      await writeFile(tokenFile, 'first.payload.signature');
      await connector('tenant').sampleAccounts();
      await writeFile(tokenFile, 'rotated.payload.signature');
      await connector('tenant').readMembership('account', 'group');
      await connector('tenant').findAccount('user');
      await connector('tenant').provision({
        action: 'disable',
        externalId: 'user',
        attributes: {},
      });
      await connector('tenant', true).provision({
        action: 'disable',
        externalId: 'user',
        attributes: {},
      });
    });
    assert.deepEqual(assertions, [
      'first.payload.signature',
      'rotated.payload.signature',
      'rotated.payload.signature',
      'rotated.payload.signature',
      'rotated.payload.signature',
    ]);
    await tenantRuntime.run({ tenantId: 'other', mode: 'production' }, async () => {
      await assert.rejects(
        connector('other').readMembership('account', 'group'),
        /could not obtain a workload assertion/,
      );
    });
    await tenantRuntime.run({ tenantId: 'tenant', mode: 'production' }, async () => {
      await assert.rejects(
        workloadAssertion('tenant', 'production', config.directoryId, 'wrong-client'),
        /Workload identity unavailable/,
      );
      await writeFile(tokenFile, 'invalid');
      await assert.rejects(
        workloadAssertion('tenant', 'production', config.directoryId, config.clientId),
        /Workload identity unavailable/,
      );
      await writeFile(tokenFile, 'a'.repeat(65537));
      await assert.rejects(
        workloadAssertion('tenant', 'production', config.directoryId, config.clientId),
        /Workload identity unavailable/,
      );
    });
    await tenantRuntime.run({ tenantId: 'tenant', mode: 'sandbox' }, async () => {
      await assert.rejects(
        workloadAssertion('tenant', 'production', config.directoryId, config.clientId),
        /sandbox policy/,
      );
    });
    assert.equal(
      new EntraConnector(
        { ...config, workloadIdentity: undefined },
        { tenant: 'tenant', actor: 'actor', secret: '' },
      ).requiresCredential,
      true,
    );
  } finally {
    if (previous === undefined) delete process.env.ENTRA_WORKLOAD_IDENTITIES;
    else process.env.ENTRA_WORKLOAD_IDENTITIES = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
