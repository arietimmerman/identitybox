import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  BasicConnector,
  ConnectorContext,
} from '../../src/modules/applications/connectors/basic.connector';
import { sandboxGuard } from '../../src/modules/applications/connectors/sandbox.connector';
import { tenantRuntime, assertExternalExecution } from '../../src/platform/database/tenant-runtime';
import { demoReadOperations } from '../../src/modules/tenants/demo-read-policy';
import { forkCopyTables, forkExcludedTables } from '../../src/modules/tenants/fork-policy';

for (const mode of ['sandbox', 'demo'] as const)
  test(`${mode} blocks every external connector execution before transport`, async () => {
    let calls = 0;
    const connector = {
      async *aggregate() {
        calls++;
      },
      async sampleAccounts() {
        calls++;
      },
      async provision() {
        calls++;
      },
      async findAccount() {
        calls++;
      },
      async readMembership() {
        calls++;
      },
      supports() {
        return true;
      },
    } as unknown as BasicConnector;
    const context: ConnectorContext = { tenant: 'tenant', actor: 'admin', secret: 'unused' };
    const guarded = tenantRuntime.run({ tenantId: 'tenant', mode }, () =>
      sandboxGuard(connector, context),
    );
    assert.equal(guarded.supports('aggregate'), true);
    for (const invoke of [
      () => guarded.aggregate()[Symbol.asyncIterator]().next(),
      () => guarded.sampleAccounts(),
      () => guarded.provision({ action: 'delete', externalId: 'account', attributes: {} }),
      () => guarded.findAccount('name'),
      () => guarded.readMembership('account', 'group'),
    ])
      await assert.rejects(invoke, /blocked by sandbox policy/);
    assert.equal(calls, 0);
  });
test('external execution requires matching tenant context and production mode', () => {
  assert.throws(() => assertExternalExecution('a'), /blocked/);
  tenantRuntime.run({ tenantId: 'a', mode: 'production' }, () => {
    assertExternalExecution('a');
    assert.throws(() => assertExternalExecution('b'), /blocked/);
  });
});
test('copy policies are disjoint and public reads never allow mutations by default', () => {
  assert.equal(demoReadOperations.has('GET accounts/:id/entitlements'), true);
  assert.equal(demoReadOperations.has('PUT accounts/:id/correlation'), false);
  assert.equal(new Set(forkCopyTables).size, forkCopyTables.length);
  for (const table of forkCopyTables) assert.equal(Object.hasOwn(forkExcludedTables, table), false);
  assert.deepEqual([...demoReadOperations].filter((x) => !x.startsWith('GET ')).sort(), [
    'POST reporting/query',
    'POST reporting/validate',
  ]);
  for (const op of [
    'POST tenant/forks',
    'POST identities',
    'DELETE identities/:id',
    'POST tasks/run',
    'GET tenant/forks',
  ])
    assert.equal(demoReadOperations.has(op), false);
});

test('CSV inventory remains local while CSV write-back is blocked', async () => {
  let reads = 0,
    writes = 0;
  const connector = {
    async *aggregate() {
      reads++;
      yield { accounts: [], authorizations: [], memberships: [] };
    },
    async sampleAccounts() {
      reads++;
      return [];
    },
    async provision() {
      writes++;
    },
  } as unknown as BasicConnector;
  const guarded = tenantRuntime.run({ tenantId: 'a', mode: 'sandbox' }, () =>
    sandboxGuard(connector, { tenant: 'a', actor: 'test', secret: '' }, true),
  );
  for await (const _batch of guarded.aggregate('csv')) {
    /* consume local inventory */
  }
  await guarded.sampleAccounts('csv');
  await assert.rejects(
    () => guarded.provision({ action: 'delete', externalId: 'id', attributes: {} }),
    /blocked/,
  );
  assert.equal(reads, 2);
  assert.equal(writes, 0);
});
