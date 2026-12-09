import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { emptyPolicyConfiguration } from '../../src/contracts/provisioning-policies';
import { AccessRequestConfiguration } from '../../src/modules/access-requests/access-request-configuration.service';
import { AccessRequestItem } from '../../src/modules/access-requests/access-request.entities';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { Application } from '../../src/modules/applications/application.entity';
import {
  entraMembership,
  entraProvision,
} from '../../src/modules/applications/connectors/definitions/entra/protocol';
import { Authorization } from '../../src/modules/applications/entitlement.entities';
import {
  executeRequestFulfillment,
  verifyRequestFulfillment,
} from '../../src/modules/provisioning/access-fulfillment';
import { ProvisioningOperation } from '../../src/modules/provisioning/provisioning-operation.entity';
import { SegregationOfDuties } from '../../src/modules/segregation-of-duties/segregation-of-duties.service';
function operation(): ProvisioningOperation {
  return Object.assign(new ProvisioningOperation(), {
    id: randomUUID(),
    tenantId: randomUUID(),
    applicationId: randomUUID(),
    identityId: randomUUID(),
    payload: { accessRequest: true, requestAction: 'remove', authorizationIds: ['entitlement'] },
    status: 'running',
    fulfillment: 'running',
    createdAt: new Date(),
    accountId: null,
  });
}
test('removal uses only reviewed assignment IDs and excludes expired and rule assignments', async () => {
  const old = randomUUID();
  let queued = 0;
  const service = new AccessRequests(
    {} as any,
    { queueRequestIn: async () => queued++ } as any,
    new SegregationOfDuties({} as any, {} as any),
  );
  const item = Object.assign(new AccessRequestItem(), {
    identityId: randomUUID(),
    targetType: 'role',
    targetId: randomUUID(),
    assignmentIds: [old],
    requestId: randomUUID(),
  });
  await service.remove(
    {
      query: async (sql: string, args: any[]) => {
        assert.match(sql, /source<>'assignment-rule'/);
        assert.match(sql, /id=ANY\(\$4::uuid\[\]\)/);
        assert.match(sql, /valid_until>now\(\)/);
        assert.deepEqual(args[3], [old]);
        return [{ id: old }];
      },
    } as any,
    randomUUID(),
    item,
  );
  assert.equal(queued, 1);
});
test('already revoked assignments reconcile without touching replacement assignments', async () => {
  const service = new AccessRequests(
    {} as any,
    { queueRequestIn: async () => {} } as any,
    new SegregationOfDuties({} as any, {} as any),
  );
  const item = Object.assign(new AccessRequestItem(), {
    targetType: 'authorization',
    assignmentIds: [randomUUID()],
  });
  await service.remove({ query: async () => [] } as any, randomUUID(), item);
  assert.match(item.fulfillmentNote!, /already revoked or expired/);
});
test('multiple accounts require explicit selection before fulfillment', async () => {
  const op = operation();
  let saved = false;
  const m = {
    findOneByOrFail: async (type: unknown) =>
      type === Application
        ? { id: op.applicationId, provisioningPolicy: emptyPolicyConfiguration() }
        : { id: op.identityId },
    findBy: async () => [{ id: 'a' }, { id: 'b' }],
    save: async () => {
      saved = true;
    },
  };
  await executeRequestFulfillment(m as any, op.tenantId, op, async () => {
    throw new Error('Must not create an account');
  });
  assert.equal(op.fulfillment, 'needs_account');
  assert.ok(saved);
});
test('disconnected removal creates a manual task and preserves overlapping grants', async () => {
  const op = operation();
  const m = {
    findOneByOrFail: async (type: unknown) =>
      type === Application
        ? {
            id: op.applicationId,
            connectorType: 'csv',
            provisioningPolicy: emptyPolicyConfiguration(),
            status: 'active',
            connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'name' },
          }
        : { id: op.identityId },
    findBy: async (type: unknown) =>
      type === Authorization
        ? [{ id: 'entitlement', kind: 'group' }]
        : [{ id: 'account', accountType: 'user' }],
    query: async () => [{ id: 'entitlement' }],
    save: async () => {},
    delete: async () => {
      throw new Error('Must not fabricate observations');
    },
  };
  await executeRequestFulfillment(m as any, op.tenantId, op, async () => {
    throw new Error('No local simulation');
  });
  assert.equal(op.fulfillment, 'manual');
  assert.deepEqual(op.payload.expectations, [{ id: 'entitlement', present: true }]);
});
test('manual completion needs a newer full observation before verification', async () => {
  const op = operation();
  op.accountId = 'account';
  op.attestedAt = new Date();
  op.payload.expectations = [{ id: 'entitlement', present: false }];
  let fresh = false;
  const m = {
    findOneByOrFail: async () => ({
      id: op.applicationId,
      connectorType: 'csv',
      provisioningPolicy: emptyPolicyConfiguration(),
      connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'name' },
    }),
    findOneBy: async () => ({ id: 'account' }),
    findBy: async () => [{ id: 'entitlement' }],
    query: async (sql: string) =>
      sql.includes('aggregation_runs') && fresh ? [{ exists: 1 }] : [],
    existsBy: async () => false,
    save: async () => {},
  };
  await verifyRequestFulfillment(m as any, op.tenantId, op);
  assert.equal(op.fulfillment, 'awaiting_verification');
  assert.equal(op.verifiedAt, null);
  fresh = true;
  await verifyRequestFulfillment(m as any, op.tenantId, op);
  assert.equal(op.fulfillment, 'verified');
  assert.ok(op.verifiedAt);
});
test('new grants during verification requeue instead of certifying stale intent', async () => {
  const op = operation();
  op.accountId = 'account';
  op.payload.expectations = [{ id: 'entitlement', present: false }];
  const m = {
    findOneByOrFail: async () => ({
      id: op.applicationId,
      provisioningPolicy: emptyPolicyConfiguration(),
    }),
    findOneBy: async () => ({ id: 'account' }),
    query: async () => [{ id: 'entitlement' }],
    save: async () => {},
  };
  await verifyRequestFulfillment(m as any, op.tenantId, op);
  assert.equal(op.fulfillment, 'pending');
  assert.equal(op.status, 'queued');
});
const config = {
  directoryId: 'directory',
  clientId: 'client',
  userProperties: [],
  groupProperties: [],
};
test('Entra verification reads every page before concluding membership is absent', async () => {
  let calls = 0;
  const transport = async (url: any) => {
    calls++;
    if (String(url).includes('oauth2')) return Response.json({ access_token: 'token' });
    if (calls === 2)
      return Response.json({
        value: [{ id: 'other' }],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/groups/group/members?$skiptoken=next',
      });
    return Response.json({ value: [{ id: 'account' }] });
  };
  assert.equal(await entraMembership(config, 'secret', 'account', 'group', transport as any), true);
  assert.equal(calls, 3);
  assert.equal(
    await entraMembership(config, 'secret', 'absent', 'group', (async (url: any) =>
      String(url).includes('oauth2')
        ? Response.json({ access_token: 'token' })
        : Response.json({ value: [] })) as any),
    false,
  );
});
test('verification rejects permission failures and off-host pagination', async () => {
  for (const result of [
    new Response('', { status: 403 }),
    Response.json({ value: [], '@odata.nextLink': 'https://attacker.invalid/token' }),
  ])
    await assert.rejects(
      entraMembership(config, 'secret', 'account', 'group', (async (url: any) =>
        String(url).includes('oauth2') ? Response.json({ access_token: 'token' }) : result) as any),
    );
});
test('repeated removals tolerate already absent membership', async () => {
  let deleted = 0;
  const transport = async (url: any, init: any) => {
    if (String(url).includes('oauth2')) return Response.json({ access_token: 'token' });
    assert.equal(init.method, 'DELETE');
    assert.ok(String(url).endsWith('/$ref'));
    deleted++;
    return new Response('', { status: 404 });
  };
  await entraProvision(config, 'secret', 'unassign', 'account', {}, 'group', transport as any);
  await entraProvision(config, 'secret', 'unassign', 'account', {}, 'group', transport as any);
  assert.equal(deleted, 2);
});
test('removal bindings are stored independently of grant bindings', async () => {
  const tenant = randomUUID(),
    target = randomUUID(),
    workflow = randomUUID();
  const writes: any[] = [];
  const manager = {
    existsBy: async () => true,
    query: async (sql: string, args: any[]) => {
      assert.match(sql, /ON CONFLICT\(tenant_id,target_role_id,target_authorization_id,action\)/);
      writes.push(args);
    },
  };
  const service = new AccessRequestConfiguration({
    run: async (_t: any, _r: any, work: any) => work(manager),
  } as any);
  await service.bindingsSave(tenant, 'admin', {
    action: 'remove',
    bindings: [{ targetType: 'role', targetId: target, workflowId: workflow }],
  });
  await service.bindingsSave(tenant, 'admin', {
    bindings: [{ targetType: 'role', targetId: target, workflowId: workflow }],
  });
  assert.equal(writes[0][4], 'remove');
  assert.equal(writes[1][4], 'grant');
});
test('a selected account must still belong to the operation identity', async () => {
  const op = operation();
  op.accountId = 'old-account';
  const m = {
    findOneByOrFail: async (type: unknown) =>
      type === Application
        ? { id: op.applicationId, provisioningPolicy: emptyPolicyConfiguration() }
        : { id: op.identityId, status: 'active' },
    findBy: async () => [{ id: 'different-account' }],
  };
  await assert.rejects(
    executeRequestFulfillment(m as any, op.tenantId, op, async () => {}),
    /no longer linked/,
  );
});
test('a pending grant cannot provision access after the identity becomes inactive', async () => {
  const op = operation();
  op.payload.requestAction = 'grant';
  const m = {
    findOneByOrFail: async (type: unknown) =>
      type === Application
        ? { id: op.applicationId, provisioningPolicy: emptyPolicyConfiguration() }
        : { id: op.identityId, status: 'inactive' },
  };
  await assert.rejects(
    executeRequestFulfillment(m as any, op.tenantId, op, async () => {}),
    /no longer active/,
  );
});
