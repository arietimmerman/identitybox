import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import {
  AccessWorkflow,
  AccessWorkflowBinding,
} from '../../src/modules/access-requests/access-request.entities';
import { Identity } from '../../src/modules/identities/identity.entity';
import { Role } from '../../src/modules/roles/role.entity';
import { Authorization } from '../../src/modules/applications/entitlement.entities';

for (const targetType of ['role', 'authorization'] as const) {
  for (const source of ['assignment-rule', 'manual', 'access-request']) {
    test(`duplicate ${targetType} request explains the ${source} assignment without claiming provisioned access`, async () => {
      const tenant = randomUUID(),
        identityId = randomUUID(),
        targetId = randomUUID(),
        workflowId = randomUUID();
      let advanced = false;
      const manager = {
        find: async (type: unknown) => {
          if (type === Identity) return [{ id: identityId, displayName: 'Subject' }];
          if (type === Role || type === Authorization) return [{ id: targetId }];
          if (type === AccessWorkflowBinding) return [{ targetType, targetId, workflowId }];
          if (type === AccessWorkflow)
            return [
              {
                id: workflowId,
                steps: [{ type: 'notification', recipients: [{ type: 'requester' }] }],
              },
            ];
          throw new Error('Unexpected lookup');
        },
        query: async (sql: string) =>
          sql.includes('role_accepts_identity_type')
            ? [{ eligible: true }]
            : [{ name: 'Selected access', source }],
        create: (_type: unknown, data: unknown) => data,
        save: async (_type: unknown, data: object) => ({ id: randomUUID(), ...data }),
      };
      const service = new AccessRequests(
        { run: async (_tenant: string, _request: string, work: Function) => work(manager) } as any,
        {} as any,
        { assertRequest: async () => {} } as any,
      );
      service.requester = async () => ({ id: identityId }) as Identity;
      service.policy = async () => ({ allowSelf: true, delegation: [] }) as any;
      service.advance = async () => {
        advanced = true;
      };
      await assert.rejects(
        service.submit(tenant, randomUUID(), {
          identityIds: [identityId],
          targets: [{ targetType, targetId }],
        }),
        (error: Error) => {
          assert.match(error.message, /Selected access/);
          assert.match(error.message, /assigned/);
          assert.match(error.message, /does not confirm provisioned access/);
          assert.equal(
            error.message.includes('automatically by a role rule'),
            source === 'assignment-rule',
          );
          assert.doesNotMatch(error.message, /already has this access/);
          return true;
        },
      );
      assert.equal(advanced, false);
    });
  }
}

test(
  'effective assignments respect tenant, identity, target, status and validity',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL,
  },
  async () => {
    const db = await new DataSource({
      type: 'postgres',
      url: process.env.TEST_ADMIN_DATABASE_URL,
    }).initialize();
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      // Session-local tables keep this test independent of migrations and real tenant records.
      for (const table of ['roles', 'authorizations'])
        await runner.query(
          `CREATE TEMP TABLE ${table}(tenant_id uuid, id uuid, name text) ON COMMIT DROP`,
        );
      for (const [table, field] of [
        ['role_assignments', 'role_id'],
        ['authorization_assignments', 'authorization_id'],
      ])
        await runner.query(
          `CREATE TEMP TABLE ${table}(id uuid, tenant_id uuid, identity_id uuid, ${field} uuid, status text, source text, valid_from timestamptz, valid_until timestamptz) ON COMMIT DROP`,
        );
      const service = new AccessRequests({} as any, {} as any, {} as any);
      const tenant = randomUUID(),
        identity = randomUUID(),
        targetId = randomUUID();
      for (const targetType of ['role', 'authorization'] as const) {
        const table = targetType === 'role' ? 'role_assignments' : 'authorization_assignments';
        const targets = targetType === 'role' ? 'roles' : 'authorizations';
        const target = { targetType, targetId };
        await runner.query(`INSERT INTO ${targets} VALUES($1,$2,'Selected access')`, [
          tenant,
          targetId,
        ]);
        const lookup = () => service.effectiveAssignment(runner.manager, tenant, identity, target);
        assert.equal(await lookup(), null);
        await runner.query(
          `INSERT INTO ${table} VALUES($1,$2,$3,$4,'active','assignment-rule',now()-interval '1 hour',NULL)`,
          [randomUUID(), tenant, identity, targetId],
        );
        assert.deepEqual(await lookup(), { name: 'Selected access', source: 'assignment-rule' });
        assert.equal(await service.effectiveGrant(runner.manager, tenant, identity, target), true);
        assert.equal(
          await service.effectiveGrant(runner.manager, randomUUID(), identity, target),
          false,
        );
        assert.equal(
          await service.effectiveGrant(runner.manager, tenant, randomUUID(), target),
          false,
        );
        assert.equal(
          await service.effectiveGrant(runner.manager, tenant, identity, {
            ...target,
            targetId: randomUUID(),
          }),
          false,
        );
        for (const update of [
          "status='revoked'",
          "status='active',valid_until=now()",
          "valid_until=NULL,valid_from=now()+interval '1 hour'",
        ]) {
          await runner.query(`UPDATE ${table} SET ${update}`);
          assert.equal(await lookup(), null);
        }
      }
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await db.destroy();
    }
  },
);
