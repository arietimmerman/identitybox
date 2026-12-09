import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import {
  AccessWorkflow,
  AccessWorkflowBinding,
} from '../../src/modules/access-requests/access-request.entities';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { Account, AccountAuthorization } from '../../src/modules/applications/account.entities';
import { Application } from '../../src/modules/applications/application.entity';
import { Authorization } from '../../src/modules/applications/entitlement.entities';
import { Identity } from '../../src/modules/identities/identity.entity';
import {
  executeRequestFulfillment,
  verifyRequestFulfillment,
} from '../../src/modules/provisioning/access-fulfillment';
import { FulfillmentController } from '../../src/modules/provisioning/fulfillment.operations';
import { ProvisioningOperation } from '../../src/modules/provisioning/provisioning-operation.entity';
import { Provisioning } from '../../src/modules/provisioning/provisioning.service';
import {
  RoleAssignment,
  RoleAuthorization,
} from '../../src/modules/roles/role-membership.entities';
import { Role } from '../../src/modules/roles/role.entity';
import { SegregationOfDuties } from '../../src/modules/segregation-of-duties/segregation-of-duties.service';
import { Workgroup, WorkgroupMember } from '../../src/modules/workgroups/workgroup.entities';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';

test(
  'removal approval, concurrency, replacement grants, provenance and task permissions',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async () => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const admin = await adminSource().initialize(),
      db = await new DataSource(databaseOptions()).initialize();
    try {
      await admin.runMigrations({ transaction: 'all' });
      const [tenant] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Removal ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Other ${randomUUID()}`,
      ]);
      const context = new TenantContext(db),
        provisioning = new Provisioning(context, new TransformService(), db),
        service = new AccessRequests(
          context,
          provisioning,
          new SegregationOfDuties(context, {} as any),
        ),
        controller = new FulfillmentController(provisioning);
      const run = <T>(f: (m: any) => Promise<T>) =>
        context.run(tenant.id, 'removal-test', f, 'test');
      const f: any = await run(async (m) => {
        const subject = await m.save(
          Identity,
          m.create(Identity, {
            tenantId: tenant.id,
            kind: 'human',
            displayName: 'Subject',
            email: `${randomUUID()}@example.test`,
          }),
        );
        const reviewer = await m.save(
          Identity,
          m.create(Identity, {
            tenantId: tenant.id,
            kind: 'human',
            displayName: 'Reviewer',
            email: `${randomUUID()}@example.test`,
          }),
        );
        const outsider = await m.save(
          Identity,
          m.create(Identity, {
            tenantId: tenant.id,
            kind: 'human',
            displayName: 'Outsider',
            email: `${randomUUID()}@example.test`,
          }),
        );
        const users = [];
        for (const i of [subject, reviewer, outsider]) {
          const [u] = await m.query(
            'INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3) RETURNING id',
            [tenant.id, i.email, i.id],
          );
          users.push(u.id);
        }
        const group = await m.save(
          Workgroup,
          m.create(Workgroup, { tenantId: tenant.id, name: 'Operators' }),
        );
        await m.save(
          WorkgroupMember,
          m.create(WorkgroupMember, {
            tenantId: tenant.id,
            workgroupId: group.id,
            identityId: reviewer.id,
          }),
        );
        const application = await m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Disconnected',
            connectorType: 'csv',
            connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'username' },
            ownerWorkgroupId: group.id,
          }),
        );
        const account = await m.save(
          Account,
          m.create(Account, {
            tenantId: tenant.id,
            applicationId: application.id,
            identityId: subject.id,
            externalId: 'user',
            username: 'user',
          }),
        );
        const entitlement = await m.save(
          Authorization,
          m.create(Authorization, {
            tenantId: tenant.id,
            applicationId: application.id,
            externalId: 'group',
            kind: 'group',
            name: 'Finance',
          }),
        );
        const role = await m.save(
          Role,
          m.create(Role, { tenantId: tenant.id, name: 'Finance role' }),
        );
        await m.save(
          RoleAuthorization,
          m.create(RoleAuthorization, {
            tenantId: tenant.id,
            roleId: role.id,
            authorizationId: entitlement.id,
          }),
        );
        const assignment = await m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: subject.id,
            roleId: role.id,
            source: 'manual',
          }),
        );
        const rule = await m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: subject.id,
            roleId: role.id,
            source: 'assignment-rule',
          }),
        );
        const workflow = await m.save(
          AccessWorkflow,
          m.create(AccessWorkflow, {
            tenantId: tenant.id,
            name: 'Removal approval',
            steps: [
              {
                type: 'approval',
                mode: 'serial',
                approvers: [{ type: 'identity', identityId: reviewer.id }],
              },
              { type: 'notification', recipients: [{ type: 'requester' }] },
            ],
          }),
        );
        await m.save(
          AccessWorkflowBinding,
          m.create(AccessWorkflowBinding, {
            tenantId: tenant.id,
            action: 'remove',
            targetRoleId: role.id,
            workflowId: workflow.id,
          }),
        );
        await m.save(
          AccountAuthorization,
          m.create(AccountAuthorization, {
            tenantId: tenant.id,
            applicationId: application.id,
            accountId: account.id,
            authorizationId: entitlement.id,
            source: 'csv',
          }),
        );
        await m.query(
          'INSERT INTO provisioning_memberships(tenant_id,application_id,account_id,authorization_id) VALUES($1,$2,$3,$4)',
          [tenant.id, application.id, account.id, entitlement.id],
        );
        return {
          subject,
          reviewer,
          outsider,
          users,
          application,
          account,
          entitlement,
          role,
          assignment,
          rule,
          workflow,
        };
      });
      await admin.transaction(async (m) => {
        await m.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
        const [administrator] = await m.query(
          'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
          [tenant.id, `${randomUUID()}@example.test`],
        );
        await m.query('SELECT initialize_platform_application($1,$2)', [
          tenant.id,
          administrator.id,
        ]);
      });
      const body = {
        action: 'remove' as const,
        identityIds: [f.subject.id],
        targets: [
          { targetType: 'role' as const, targetId: f.role.id, assignmentIds: [f.assignment.id] },
        ],
      };
      await assert.rejects(service.submit(tenant.id, f.users[2], body), /cannot request/);
      await assert.rejects(service.removalCatalog(other.id, f.users[0], f.subject.id));
      await assert.rejects(
        service.submit(tenant.id, f.users[0], {
          ...body,
          targets: [{ ...body.targets[0], assignmentIds: [f.rule.id] }],
        }),
        /no longer removable/,
      );
      const catalog = await service.removalCatalog(tenant.id, f.users[0], f.subject.id);
      assert.equal(catalog.items.find((x: any) => x.assignmentId === f.rule.id).removable, false);
      const request = await service.submit(tenant.id, f.users[0], body);
      const replacement: any = await run((m) =>
        m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: f.subject.id,
            roleId: f.role.id,
            source: 'manual',
          }),
        ),
      );
      const approval = request.items[0].approvals[0];
      const decisions = await Promise.allSettled([
        service.decide(tenant.id, f.users[1], approval.id, { decision: 'approve' }),
        service.decide(tenant.id, f.users[1], approval.id, { decision: 'approve' }),
      ]);
      assert.equal(decisions.filter((r) => r.status === 'fulfilled').length, 1);
      await run(async (m) => {
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: f.assignment.id }))
            .status,
          'revoked',
        );
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: replacement.id }))
            .status,
          'active',
        );
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: f.rule.id })).status,
          'active',
        );
        const ops = await m.findBy(ProvisioningOperation, {
          tenantId: tenant.id,
          requestItemId: request.items[0].id,
        });
        assert.equal(ops.length, 1);
        await executeRequestFulfillment(m, tenant.id, ops[0], async () => {
          throw new Error('Disconnected');
        });
        assert.deepEqual(ops[0].payload.expectations, [{ id: f.entitlement.id, present: true }]);
        // A fresh aggregation replaces observations without erasing ownership.
        await m.delete(AccountAuthorization, { tenantId: tenant.id, accountId: f.account.id });
        assert.equal(
          (
            await m.query(
              'SELECT * FROM provisioning_memberships WHERE tenant_id=$1 AND account_id=$2',
              [tenant.id, f.account.id],
            )
          ).length,
          1,
        );
      });
      const ops: any = await controller.list(tenant.id, { userId: f.users[1] } as any);
      assert.equal(ops.length, 1);
      assert.equal((await controller.list(tenant.id, { userId: f.users[2] } as any)).length, 0);
      const queue = await controller.queue(tenant.id, { userId: f.users[1] } as any, {
        scope: 'mine',
        group: 'needs_attention',
      });
      assert.equal(queue.total, 1);
      assert.equal(queue.items[0].id, ops[0].id);
      assert.equal(queue.counts.needs_attention, 1);
      const detail = await controller.detail(
        tenant.id,
        { userId: f.users[1] } as any,
        ops[0].id,
        'mine',
      );
      assert.equal(detail.request_id, request.id);
      assert.equal(detail.entitlement_count, 1);
      const requirements = await controller.entitlements(
        tenant.id,
        { userId: f.users[1] } as any,
        ops[0].id,
        { scope: 'mine' },
      );
      assert.equal(requirements.items[0].present, true, 'another valid grant preserves access');
      const choices = await controller.applications(tenant.id, { userId: f.users[1] } as any, {
        scope: 'mine',
      });
      assert.equal(choices.total, 1);
      const hidden = await controller.queue(tenant.id, { userId: f.users[2] } as any, {
        scope: 'all',
      });
      assert.equal(hidden.total, 0, 'all scope does not expand nonadministrator visibility');
      await assert.rejects(
        controller.detail(tenant.id, { userId: f.users[2] } as any, ops[0].id),
        /not found/,
      );
      await assert.rejects(
        controller.detail(other.id, { userId: f.users[1] } as any, ops[0].id),
        /not found/,
      );
      await assert.rejects(
        controller.attest(tenant.id, { userId: f.users[2] } as any, ops[0].id, { comment: 'Done' }),
      );
      await controller.attest(tenant.id, { userId: f.users[1] } as any, ops[0].id, {
        comment: 'Membership retained because another grant still requires it.',
      });
      await run(async (m) => {
        const op = await m.findOneByOrFail(ProvisioningOperation, {
          tenantId: tenant.id,
          id: ops[0].id,
        });
        await verifyRequestFulfillment(m, tenant.id, op);
        assert.equal(op.fulfillment, 'awaiting_verification');
      });
      const cancel = await service.submit(tenant.id, f.users[0], {
        ...body,
        targets: [{ ...body.targets[0], assignmentIds: [replacement.id] }],
      });
      await service.cancel(tenant.id, f.users[0], cancel.id);
      await assert.rejects(
        service.decide(tenant.id, f.users[1], cancel.items[0].approvals[0].id, {
          decision: 'approve',
        }),
      );
      await run(async (m) => {
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: replacement.id }))
            .status,
          'active',
        );
      });
      await run(async (m) => {
        await m.delete(AccessWorkflowBinding, {
          tenantId: tenant.id,
          action: 'remove',
          targetRoleId: f.role.id,
        });
      });
      const immediate = await service.submit(tenant.id, f.users[0], {
        ...body,
        targets: [{ ...body.targets[0], assignmentIds: [replacement.id] }],
      });
      assert.equal(immediate.items[0].status, 'approved');
      assert.equal(immediate.items[0].approvals.length, 0);
      await run(async (m) => {
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: replacement.id }))
            .status,
          'revoked',
        );
      });
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
