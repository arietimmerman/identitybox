import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { QueryFailedError } from 'typeorm';
import { Application } from '../../src/modules/applications/application.entity';
import { Identity } from '../../src/modules/identities/identity.entity';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import { RoleInclusion } from '../../src/modules/roles/role-membership.entities';
import { Role } from '../../src/modules/roles/role.entity';
import { RoleBody } from '../../src/modules/roles/roles.dto';
import { Roles } from '../../src/modules/roles/roles.service';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';

function fixture() {
  const tenant = randomUUID(),
    parent = { id: randomUUID(), name: 'Parent', version: 1, status: 'active' },
    child = { id: randomUUID(), name: 'Child' };
  let deleted = false,
    inserted: unknown[] = [];
  const manager = {
    query: async (sql: string): Promise<any[]> =>
      sql.includes(' AS invalid')
        ? [{ invalid: false }]
        : sql.includes(' AS assigned')
          ? [{ assigned: false }]
          : [],
    findOneBy: async (_entity: unknown, _where: { id: string }): Promise<any> => parent,
    find: async (entity: unknown): Promise<any[]> => (entity === Role ? [child] : []),
    save: async (_entity: unknown, value: unknown) => value,
    delete: async (entity: unknown) => {
      if (entity === RoleInclusion) deleted = true;
    },
    insert: async (_entity: unknown, rows: unknown[]) => {
      inserted = rows;
    },
  };
  const queued: string[] = [];
  const context = { run: async (_t: string, _r: string, work: Function) => work(manager) };
  const service = new Roles(
    context as unknown as TenantContext,
    {
      evaluateBatch: async (_t: string, _a: string, rows: { id: string }[]) =>
        Object.fromEntries(rows.map((r) => [r.id, { matches: true }])),
    } as unknown as TransformService,
    {
      queueIn: async (_m: unknown, _t: string, app: Application, identity: Identity) => {
        queued.push(`${identity.id}:${app.id}`);
      },
    } as unknown as Provisioning,
  );
  return {
    tenant,
    parent,
    child,
    manager,
    service,
    queued,
    deleted: () => deleted,
    inserted: () => inserted,
  };
}

test('role saves replace supplied inclusions and preserve omitted inclusions', async () => {
  const f = fixture();
  await f.service.save(f.tenant, 'test', { name: 'Parent', version: 1 }, f.parent.id);
  assert.equal(f.deleted(), false);
  await f.service.save(
    f.tenant,
    'test',
    { name: 'Parent', version: 1, includedRoleIds: [f.child.id] },
    f.parent.id,
  );
  assert.deepEqual(f.inserted(), [
    { tenantId: f.tenant, roleId: f.parent.id, includedRoleId: f.child.id },
  ]);
  const empty = fixture();
  await empty.service.save(
    empty.tenant,
    'test',
    { name: 'Parent', version: 1, includedRoleIds: [] },
    empty.parent.id,
  );
  assert.equal(empty.deleted(), true);
  assert.deepEqual(empty.inserted(), []);
});

test('self references, duplicate roles, missing roles and stale edits are rejected', async () => {
  for (const kind of ['self', 'duplicate', 'missing', 'stale']) {
    const f = fixture();
    const body: RoleBody = { name: 'Parent', version: 1, includedRoleIds: [f.child.id] };
    if (kind === 'self') body.includedRoleIds = [f.parent.id];
    if (kind === 'duplicate') body.includedRoleIds = [f.child.id, f.child.id];
    if (kind === 'missing') f.manager.find = async () => [];
    if (kind === 'stale') body.version = 0;
    await assert.rejects(f.service.save(f.tenant, 'test', body, f.parent.id));
    assert.equal(f.deleted(), false);
  }
});

test('database cycle rejection is returned as a useful validation error', async () => {
  const f = fixture();
  f.manager.insert = async () => {
    throw new QueryFailedError('insert', [], Object.assign(new Error('cycle'), { code: '23514' }));
  };
  await assert.rejects(
    f.service.save(
      f.tenant,
      'test',
      { name: 'Parent', version: 1, includedRoleIds: [f.child.id] },
      f.parent.id,
    ),
    /cannot contain a cycle/,
  );
});

test('access refresh covers removed and added application access once per member', async () => {
  const f = fixture();
  let reads = 0;
  f.manager.query = async (sql) => {
    if (sql.includes(' AS invalid')) return [{ invalid: false }];
    if (sql.includes(' AS assigned')) return [{ assigned: false }];
    if (!sql.startsWith('WITH RECURSIVE ancestors')) return [];
    reads++;
    return reads === 1
      ? [
          { identity_id: 'member', application_id: 'old' },
          { identity_id: 'member', application_id: 'shared' },
        ]
      : [
          { identity_id: 'member', application_id: 'new' },
          { identity_id: 'member', application_id: 'shared' },
        ];
  };
  // Capture the requested application and identity without depending on database IDs.
  f.manager.findOneBy = async (entity: unknown, where: { id: string }) =>
    entity === Role ? f.parent : { id: where.id };
  await f.service.save(
    f.tenant,
    'test',
    { name: 'Parent', version: 1, includedRoleIds: [] },
    f.parent.id,
  );
  assert.deepEqual(f.queued, ['member:old', 'member:shared', 'member:new']);
});

test('role saves do not evaluate assignment rules inline', async () => {
  const f = fixture();
  f.service.reconcile = async () => {
    throw new Error('Rules must run in the background');
  };
  const saved = await f.service.save(
    f.tenant,
    'test',
    {
      name: 'Parent',
      version: 1,
      assignmentRule: {
        type: 'javascript',
        code: 'return identity.attributes.department === \"Finance\";',
      },
    },
    f.parent.id,
  );
  assert.equal(saved.assignmentRule?.type, 'javascript');
});

test('unchanged automatic membership does not provision again and manual grants survive rule removal', async () => {
  const { RoleAssignment } = await import('../../src/modules/roles/role-membership.entities');
  const f = fixture();
  const automatic = { identityId: 'member', source: 'assignment-rule', status: 'active' };
  const manual = { identityId: 'manual', source: 'access-request', status: 'active' };
  const role = {
    ...f.parent,
    assignmentRule: {
      type: 'javascript',
      code: 'return identity.attributes.department === \"Finance\";',
    },
  };
  f.manager.find = async (entity) =>
    entity === Identity
      ? [{ id: 'member', status: 'active', attributes: { department: 'Finance' } }]
      : entity === RoleAssignment
        ? [automatic, manual]
        : [];
  let writes = 0,
    accessQueries = 0;
  f.manager.save = async (_entity, value) => {
    writes++;
    return value;
  };
  f.manager.query = async (sql) => {
    if (sql.includes('pg_advisory_xact_lock')) return [];
    if (sql.includes('role_accepts_identity_type')) return [{ id: 'member' }];
    accessQueries++;
    return [];
  };
  await f.service.reconcile(f.manager as any, f.tenant, role as any);
  assert.equal(writes, 0);
  assert.equal(accessQueries, 0);
  await f.service.reconcile(f.manager as any, f.tenant, { ...role, assignmentRule: null } as any);
  assert.equal(automatic.status, 'revoked');
  assert.equal(manual.status, 'active');
  assert.equal(writes, 1);
  assert.equal(accessQueries, 1);
});

test('filter assignment rules are validated against the tenant catalog before saving', async () => {
  const f = fixture();
  await assert.rejects(
    f.service.save(
      f.tenant,
      'test',
      {
        name: 'Parent',
        version: 1,
        assignmentRule: {
          type: 'filter',
          filter: { kind: 'condition', field: 'missingAttribute', op: 'eq', value: 'x' },
        },
      },
      f.parent.id,
    ),
    /Unknown field/,
  );
  assert.equal(f.deleted(), false);
});
