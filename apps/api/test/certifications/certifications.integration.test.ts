import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Account, AccountAuthorization } from '../../src/modules/applications/account.entities';
import { Application } from '../../src/modules/applications/application.entity';
import {
  Authorization,
  AuthorizationAssignment,
} from '../../src/modules/applications/entitlement.entities';
import { Certifications } from '../../src/modules/certifications/certifications.service';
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
  RoleInclusion,
} from '../../src/modules/roles/role-membership.entities';
import { Role } from '../../src/modules/roles/role.entity';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { TransformService } from '../../src/platform/transforms/service';

test(
  'campaign lifecycle: immutable evidence, permissions, concurrent decisions and verified removal',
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
        `Certification ${randomUUID()}`,
      ]);
      const [other] = await admin.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [
        `Certification other ${randomUUID()}`,
      ]);
      const context = new TenantContext(db),
        service = new Certifications(context, db);
      const run = <T>(work: (m: any) => Promise<T>) =>
        context.run(tenant.id, randomUUID(), work, 'test');
      const f: any = await run(async (m) => {
        const identity = async (name: string) =>
          m.save(
            Identity,
            m.create(Identity, {
              tenantId: tenant.id,
              displayName: name,
              email: `${randomUUID()}@example.test`,
              kind: 'human',
            }),
          );
        const reviewer = await identity('Reviewer'),
          subject = await identity('Subject'),
          missing = await identity('No manager'),
          outsider = await identity('Outsider');
        await m.update(
          Identity,
          { tenantId: tenant.id, id: subject.id },
          { managerId: reviewer.id },
        );
        const users = [];
        for (const [i, isAdmin] of [
          [reviewer, false],
          [subject, false],
          [outsider, true],
        ]) {
          const [user] = await m.query(
            'INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3) RETURNING id',
            [tenant.id, i.email, i.id],
          );
          users.push(user.id);
        }
        const app = await m.save(
          Application,
          m.create(Application, {
            tenantId: tenant.id,
            name: 'Payroll',
            connectorType: 'csv',
            connectorConfig: { delimiter: ',', idColumn: 'id', usernameColumn: 'username' },
            ownerIdentityId: reviewer.id,
          }),
        );
        const account = await m.save(
          Account,
          m.create(Account, {
            tenantId: tenant.id,
            applicationId: app.id,
            identityId: subject.id,
            externalId: 'subject',
            username: 'subject',
          }),
        );
        const entitlement = await m.save(
          Authorization,
          m.create(Authorization, {
            tenantId: tenant.id,
            applicationId: app.id,
            name: 'Read payroll',
            kind: 'group',
            externalId: 'read',
          }),
        );
        const role = await m.save(
          Role,
          m.create(Role, { tenantId: tenant.id, name: 'Payroll role' }),
        );
        const child = await m.save(
          Role,
          m.create(Role, { tenantId: tenant.id, name: 'Payroll reader' }),
        );
        await m.save(
          RoleInclusion,
          m.create(RoleInclusion, {
            tenantId: tenant.id,
            roleId: role.id,
            includedRoleId: child.id,
          }),
        );
        await m.save(
          RoleAuthorization,
          m.create(RoleAuthorization, {
            tenantId: tenant.id,
            roleId: child.id,
            authorizationId: entitlement.id,
          }),
        );
        const grant = await m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: subject.id,
            roleId: role.id,
            source: 'manual',
          }),
        );
        const automatic = await m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: subject.id,
            roleId: role.id,
            source: 'assignment-rule',
          }),
        );
        const orphan = await m.save(
          AuthorizationAssignment,
          m.create(AuthorizationAssignment, {
            tenantId: tenant.id,
            identityId: missing.id,
            authorizationId: entitlement.id,
            source: 'manual',
          }),
        );
        const own = await m.save(
          AuthorizationAssignment,
          m.create(AuthorizationAssignment, {
            tenantId: tenant.id,
            identityId: reviewer.id,
            authorizationId: entitlement.id,
            source: 'manual',
          }),
        );
        await m.save(
          AccountAuthorization,
          m.create(AccountAuthorization, {
            tenantId: tenant.id,
            applicationId: app.id,
            accountId: account.id,
            authorizationId: entitlement.id,
            source: 'csv',
          }),
        );
        return {
          reviewer,
          subject,
          missing,
          outsider,
          users,
          app,
          account,
          entitlement,
          role,
          child,
          grant,
          automatic,
          orphan,
          own,
        };
      });
      await admin.transaction(async (m) => {
        await m.query(
          "SELECT set_config('app.tenant_id',$1,true),set_config('app.actor','test',true)",
          [tenant.id],
        );
        await m.query('SELECT initialize_platform_application($1,$2)', [tenant.id, f.users[2]]);
      });
      const create = (reviewerMode: 'manager' | 'application-owner' = 'manager') =>
        service.create(tenant.id, f.users[2], {
          name: 'Quarterly review',
          applicationId: f.app.id,
          identityType: 'human',
          reviewerMode,
          dueAt: new Date(Date.now() + 86400000).toISOString(),
        });
      await assert.rejects(
        service.create(tenant.id, f.users[0], {
          name: 'Forbidden',
          applicationId: f.app.id,
          identityType: 'human',
          reviewerMode: 'manager',
          dueAt: new Date(Date.now() + 86400000).toISOString(),
        }),
        /administrators/,
      );
      const scoped = (scope: object) =>
        service.create(tenant.id, f.users[2], {
          name: 'Scoped membership review',
          reviewerMode: 'manager',
          dueAt: new Date(Date.now() + 86400000).toISOString(),
          ...scope,
        });
      await assert.rejects(scoped({ identityIds: [randomUUID()] }), /not found in this tenant/);
      await assert.rejects(scoped({ reviewerMode: 'application-owner' }), /Select an application/);
      await assert.rejects(
        scoped({ membershipType: 'role', authorizationIds: [f.entitlement.id] }),
        /must match/,
      );
      const roleScope = await scoped({
        membershipType: 'role',
        identityIds: [f.subject.id],
        roleIds: [f.role.id],
      });
      assert.equal((await service.launch(tenant.id, f.users[2], roleScope.id)).count, 1);
      const roleReview = (await service.details(tenant.id, f.users[0], roleScope.id)).items[0];
      assert.equal(roleReview.assignment_id, f.grant.id);
      await service.decide(tenant.id, f.users[0], roleScope.id, roleReview.id, {
        decision: 'keep',
        version: roleReview.version,
      });
      const entitlementScope = await scoped({
        membershipType: 'authorization',
        identityIds: [f.missing.id],
        authorizationIds: [f.entitlement.id],
      });
      assert.equal((await service.launch(tenant.id, f.users[2], entitlementScope.id)).count, 1);
      assert.equal(
        (await service.details(tenant.id, f.users[2], entitlementScope.id)).items[0].assignment_id,
        f.orphan.id,
      );
      const mixedScope = await scoped({ roleIds: [f.role.id] });
      assert.equal(
        (await service.launch(tenant.id, f.users[2], mixedScope.id)).count,
        1,
        'selecting roles alone must not include every entitlement',
      );
      const emptyScope = await scoped({ applicationId: f.app.id, identityIds: [f.outsider.id] });
      await assert.rejects(
        service.launch(tenant.id, f.users[2], emptyScope.id),
        /No active direct assignments/,
      );
      const options = await service.targets(tenant.id, f.users[2], 'role', f.app.id, 'Payroll', 0);
      assert.equal(options.items.length, 2);
      assert.equal(
        (await service.targets(tenant.id, f.users[2], 'authorization', f.app.id, 'Read payroll', 0))
          .items[0].id,
        f.entitlement.id,
      );
      const campaign = await create();
      assert.equal(
        (await service.list(tenant.id, f.users[0])).items.some((c: any) => c.id === campaign.id),
        false,
      );
      assert.equal((await service.launch(tenant.id, f.users[2], campaign.id)).count, 3);
      await assert.rejects(service.launch(tenant.id, f.users[2], campaign.id), /draft/);
      const data = await service.details(tenant.id, f.users[2], campaign.id);
      assert.equal(data.total, 3);
      const missingReviewers = await service.details(
        tenant.id,
        f.users[2],
        campaign.id,
        0,
        false,
        'needs-reviewer',
      );
      assert.equal(missingReviewers.filtered_total, 2);
      assert.equal(missingReviewers.items.length, 2);
      assert.equal(missingReviewers.total, 3, 'filters preserve campaign-wide totals');
      assert.equal(missingReviewers.pending, 3, 'closure still uses all unresolved reviews');
      const reviewerSearch = await service.details(
        tenant.id,
        f.users[2],
        campaign.id,
        0,
        false,
        'all',
        'Reviewer',
      );
      assert.equal(reviewerSearch.filtered_total, 2);
      assert.ok(
        reviewerSearch.items.some((item: any) => item.reviewer_identity_id === f.reviewer.id),
      );
      assert.ok(reviewerSearch.items.some((item: any) => item.identity_id === f.reviewer.id));
      const personalMissing = await service.details(
        tenant.id,
        f.users[0],
        campaign.id,
        0,
        true,
        'needs-reviewer',
      );
      assert.equal(
        personalMissing.filtered_total,
        0,
        'personal filters cannot expose other review assignments',
      );
      assert.equal(personalMissing.total, 1);
      const filteredCampaigns = await service.list(
        tenant.id,
        f.users[2],
        0,
        false,
        'needs-reviewer',
        'Quarterly',
      );
      assert.equal(filteredCampaigns.total, 1);
      assert.equal(filteredCampaigns.items[0].id, campaign.id);
      const emptyCampaignPage = await service.list(
        tenant.id,
        f.users[2],
        50,
        false,
        'needs-reviewer',
        'Quarterly',
      );
      assert.equal(emptyCampaignPage.items.length, 0);
      assert.equal(emptyCampaignPage.total, 1, 'empty pages retain the filtered total');

      const reviewQueue = await service.reviewQueue(tenant.id, f.users[0]);
      assert.ok(reviewQueue.items.some((i: any) => i.campaign_id === campaign.id));
      assert.ok(
        reviewQueue.items.every(
          (i: any) => i.reviewer_identity_id === f.reviewer.id && i.decision === null,
        ),
      );
      assert.equal(reviewQueue.limit, 20);
      assert.ok(reviewQueue.items.length <= 20);
      assert.equal(
        (await service.reviewQueue(tenant.id, f.users[2])).total,
        0,
        'admin authority never broadens personal review queues',
      );
      assert.ok(
        (await service.reviewQueue(tenant.id, f.users[0], 'reviewed')).items.some(
          (i: any) => i.id === roleReview.id && i.decision === 'keep',
        ),
      );
      assert.ok(
        reviewQueue.items.some((i: any) => i.campaign_id === mixedScope.id),
        'pending work spans campaigns',
      );
      assert.equal(
        (await service.reviewQueue(tenant.id, f.users[0], 'pending', 'does not exist')).total,
        0,
      );
      const searchedQueue = await service.reviewQueue(tenant.id, f.users[0], 'pending', 'payroll');
      assert.ok(searchedQueue.items.length > 0, 'application names are searchable');
      assert.equal(
        searchedQueue.pending,
        reviewQueue.pending,
        'search does not change global remaining count',
      );

      assert.deepEqual(data.campaign.reviewer_names, ['Reviewer']);
      assert.equal(data.campaign.reviewer_count, 1);
      assert.equal(data.campaign.needs_reviewer, 2);
      const listed = (await service.list(tenant.id, f.users[2])).items.find(
        (c: any) => c.id === campaign.id,
      );
      assert.deepEqual(listed.reviewer_names, data.campaign.reviewer_names);
      assert.equal(listed.needs_reviewer, 2);
      const personal = await service.details(tenant.id, f.users[0], campaign.id, 0, true);
      assert.deepEqual(personal.campaign.reviewer_names, ['Reviewer']);
      assert.equal(personal.campaign.reviewer_count, 1);
      assert.equal(personal.campaign.needs_reviewer, 0);
      assert.equal(
        (await service.list(tenant.id, f.users[2], 0, true)).items.length,
        0,
        'personal view excludes campaigns not assigned to the administrator',
      );
      await assert.rejects(
        service.details(tenant.id, f.users[2], campaign.id, 0, true),
        /not assigned/,
      );
      await run((m) =>
        m.query(
          `INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
        SELECT $1,$2,id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.admin'`,
          [tenant.id, f.users[0]],
        ),
      );
      assert.equal((await service.details(tenant.id, f.users[0], campaign.id)).total, 3);
      assert.equal(
        (await service.details(tenant.id, f.users[0], campaign.id, 0, true)).total,
        1,
        'personal detail and counts remain reviewer scoped for administrators',
      );
      assert.equal((await service.list(tenant.id, f.users[0], 0, true)).items[0].total, 1);
      await run((m) =>
        m.query(
          `DELETE FROM platform_memberships WHERE tenant_id=$1 AND user_id=$2
        AND permission_id IN (SELECT id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.admin')`,
          [tenant.id, f.users[0]],
        ),
      );

      const item = data.items.find((i: any) => i.assignment_id === f.grant.id);
      assert.equal(item.snapshot.entitlements[0].id, f.entitlement.id);
      assert.equal(item.snapshot.observations.length, 1);
      assert.equal(
        data.items.some((i: any) => i.assignment_id === f.automatic.id),
        false,
      );
      assert.equal((await service.details(tenant.id, f.users[0], campaign.id)).total, 1);
      await assert.rejects(service.details(tenant.id, f.users[1], campaign.id), /not assigned/);
      await assert.rejects(service.details(other.id, f.users[2], campaign.id));
      await assert.rejects(service.reviewQueue(other.id, f.users[0]), /User not found/);
      assert.equal(
        (
          await context.run(other.id, randomUUID(), (m) =>
            m.query('SELECT * FROM certification_items WHERE id=$1', [item.id]),
          )
        ).length,
        0,
      );
      await assert.rejects(
        run((m) =>
          m.query(
            "UPDATE certification_items SET snapshot='{}'::jsonb WHERE tenant_id=$1 AND id=$2",
            [tenant.id, item.id],
          ),
        ),
        /immutable/,
      );
      await assert.rejects(
        service.decide(tenant.id, f.users[2], campaign.id, item.id, {
          decision: 'keep',
          version: item.version,
        }),
        /assigned independent reviewer/,
      );
      const missing = data.items.find((i: any) => i.assignment_id === f.orphan.id);
      assert.equal(missing.reviewer_identity_id, null);
      await assert.rejects(
        service.reassign(tenant.id, f.users[2], campaign.id, missing.id, {
          reviewerIdentityId: f.missing.id,
          comment: 'Self',
          version: missing.version,
        }),
        /independent/,
      );
      await service.reassign(tenant.id, f.users[2], campaign.id, missing.id, {
        reviewerIdentityId: f.reviewer.id,
        comment: 'Cover missing manager',
        version: missing.version,
      });
      const decisions = await Promise.allSettled([
        service.decide(tenant.id, f.users[0], campaign.id, item.id, {
          decision: 'revoke',
          version: item.version,
          comment: 'No longer needed',
        }),
        service.decide(tenant.id, f.users[0], campaign.id, item.id, {
          decision: 'revoke',
          version: item.version,
        }),
      ]);
      assert.equal(decisions.filter((r) => r.status === 'fulfilled').length, 1);
      await assert.rejects(
        run((m) =>
          m.query(
            "UPDATE certification_items SET decision='keep',comment='tampered' WHERE tenant_id=$1 AND id=$2",
            [tenant.id, item.id],
          ),
        ),
        /immutable/,
      );
      const ops: any[] = await run((m) =>
        m.findBy(ProvisioningOperation, { tenantId: tenant.id, certificationItemId: item.id }),
      );
      assert.equal(ops.length, 1);
      assert.equal(ops[0].requestItemId, null);
      await run(async (m) => {
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: f.grant.id })).status,
          'revoked',
        );
        assert.equal(
          (await m.findOneByOrFail(RoleAssignment, { tenantId: tenant.id, id: f.automatic.id }))
            .status,
          'active',
        );
        await executeRequestFulfillment(m, tenant.id, ops[0], async () => {
          throw new Error('Must not create an account');
        });
        assert.deepEqual(ops[0].payload.expectations, [{ id: f.entitlement.id, present: true }]);
        assert.equal(ops[0].fulfillment, 'manual');
      });
      const fulfillment = new FulfillmentController(
        new Provisioning(context, new TransformService(), db),
      );
      assert.equal(
        (await fulfillment.list(tenant.id, { userId: f.users[2] } as any, 'mine')).length,
        0,
        'personal fulfillment excludes unassigned operations even for administrators',
      );
      assert.equal(
        (await fulfillment.list(tenant.id, { userId: f.users[2] } as any, 'all')).length,
        1,
      );
      assert.equal(
        (await fulfillment.list(tenant.id, { userId: f.users[0] } as any, 'mine')).length,
        1,
      );

      assert.ok(
        (await fulfillment.list(tenant.id, { userId: f.users[0] } as any)).some(
          (op: any) => op.id === ops[0].id,
        ),
      );
      await assert.rejects(
        fulfillment.attest(tenant.id, { userId: f.users[1] } as any, ops[0].id, {
          comment: 'Unauthorized',
        }),
      );
      await fulfillment.attest(tenant.id, { userId: f.users[0] } as any, ops[0].id, {
        comment: 'Other valid grant retains access',
      });
      await run(async (m) => {
        const op = await m.findOneByOrFail(ProvisioningOperation, {
          tenantId: tenant.id,
          id: ops[0].id,
        });
        await verifyRequestFulfillment(m, tenant.id, op);
        assert.equal(op.fulfillment, 'awaiting_verification');
        await m.query(
          "UPDATE provisioning_operations SET attested_at=now()-interval '1 minute' WHERE tenant_id=$1 AND id=$2",
          [tenant.id, op.id],
        );
        await m.query(
          "INSERT INTO aggregation_runs(tenant_id,application_id,application_version,status,created_at) VALUES($1,$2,1,'succeeded',now()-interval '30 seconds')",
          [tenant.id, f.app.id],
        );
        await m.query('UPDATE accounts SET last_observed_at=now() WHERE tenant_id=$1 AND id=$2', [
          tenant.id,
          f.account.id,
        ]);
        const fresh = await m.findOneByOrFail(ProvisioningOperation, {
          tenantId: tenant.id,
          id: op.id,
        });
        await verifyRequestFulfillment(m, tenant.id, fresh);
        assert.equal(fresh.fulfillment, 'verified');
      });
      const unresolved = (await service.details(tenant.id, f.users[2], campaign.id)).items.find(
        (i: any) => i.id === missing.id,
      );
      await run((m) =>
        m.query(
          "UPDATE authorization_assignments SET reason='Changed after launch' WHERE tenant_id=$1 AND id=$2",
          [tenant.id, f.orphan.id],
        ),
      );
      await assert.rejects(
        service.decide(tenant.id, f.users[0], campaign.id, missing.id, {
          decision: 'keep',
          version: unresolved.version,
        }),
        /changed or expired/,
      );
      const ownerCampaign = await create('application-owner');
      await service.launch(tenant.id, f.users[2], ownerCampaign.id);
      const own = (await service.details(tenant.id, f.users[2], ownerCampaign.id)).items.find(
        (i: any) => i.assignment_id === f.own.id,
      );
      assert.equal(own.reviewer_identity_id, null);
      assert.match(own.resolution_reason, /Self-review/);
      await run((m) =>
        m.query(
          "UPDATE certification_items SET next_reminder_at=now()-interval '1 minute' WHERE tenant_id=$1 AND id=$2",
          [tenant.id, missing.id],
        ),
      );
      await service.remind();
      const reminders = await run((m) =>
        m.query(
          "SELECT * FROM access_notifications WHERE tenant_id=$1 AND certification_item_id=$2 AND subject LIKE 'Reminder:%'",
          [tenant.id, missing.id],
        ),
      );
      assert.equal((reminders as any[]).length, 1);
      await service.remind();
      assert.equal(
        (
          (await run((m) =>
            m.query(
              "SELECT * FROM access_notifications WHERE tenant_id=$1 AND certification_item_id=$2 AND subject LIKE 'Reminder:%'",
              [tenant.id, missing.id],
            ),
          )) as any[]
        ).length,
        1,
      );
      await run((m) =>
        m.query(
          "UPDATE certification_campaigns SET due_at=now()-interval '1 day' WHERE tenant_id=$1 AND id=$2",
          [tenant.id, campaign.id],
        ),
      );
      assert.ok((await service.details(tenant.id, f.users[2], campaign.id)).pending > 0);
      assert.ok(
        (await service.list(tenant.id, f.users[2], 0, false, 'overdue')).items.some(
          (c: any) => c.id === campaign.id,
        ),
      );

      await assert.rejects(service.close(tenant.id, f.users[2], campaign.id), /unresolved/);
      await service.close(
        tenant.id,
        f.users[2],
        campaign.id,
        'Changed access will be reviewed in a new campaign',
      );
      await assert.rejects(
        service.decide(tenant.id, f.users[0], campaign.id, missing.id, {
          decision: 'keep',
          version: unresolved.version,
        }),
        /not active/,
      );

      assert.ok(
        !(await service.reviewQueue(tenant.id, f.users[0])).items.some(
          (i: any) => i.campaign_id === campaign.id,
        ),
        'closed campaigns never appear in pending work',
      );
      assert.ok(
        (await service.reviewQueue(tenant.id, f.users[0], 'reviewed')).items.some(
          (i: any) => i.id === item.id && i.decision === 'revoke',
        ),
        'completed decisions remain available after closure',
      );
      assert.ok(
        !(await service.list(tenant.id, f.users[2], 0, false, 'overdue')).items.some(
          (c: any) => c.id === campaign.id,
        ),
        'closed campaigns are excluded from actionable overdue work',
      );
      const evidence = await service.export(tenant.id, f.users[2], campaign.id);
      assert.match(evidence.csv, /unresolved/);
      assert.match(evidence.csv, /Cover missing manager/);
      assert.match(evidence.csv, /snapshot/);
      await assert.rejects(service.export(tenant.id, f.users[0], campaign.id), /administrators/);
      const freshEntitlement = await scoped({
        membershipType: 'authorization',
        identityIds: [f.missing.id],
        authorizationIds: [f.entitlement.id],
      });
      await service.launch(tenant.id, f.users[2], freshEntitlement.id);
      let directReview = (await service.details(tenant.id, f.users[2], freshEntitlement.id))
        .items[0];
      await service.reassign(tenant.id, f.users[2], freshEntitlement.id, directReview.id, {
        reviewerIdentityId: f.reviewer.id,
        comment: 'Review direct entitlement membership',
        version: directReview.version,
      });
      directReview = (await service.details(tenant.id, f.users[0], freshEntitlement.id)).items[0];
      await service.decide(tenant.id, f.users[0], freshEntitlement.id, directReview.id, {
        decision: 'revoke',
        version: directReview.version,
      });
      await run(async (m) => {
        assert.equal(
          (
            await m.findOneByOrFail(AuthorizationAssignment, {
              tenantId: tenant.id,
              id: f.orphan.id,
            })
          ).status,
          'revoked',
        );
        assert.equal(
          (
            await m.findBy(ProvisioningOperation, {
              tenantId: tenant.id,
              certificationItemId: directReview.id,
            })
          ).length,
          1,
        );
      });
      const standalone = await run(async (m) => {
        const role = await m.save(
          Role,
          m.create(Role, { tenantId: tenant.id, name: 'Standalone role' }),
        );
        await m.save(
          RoleAssignment,
          m.create(RoleAssignment, {
            tenantId: tenant.id,
            identityId: f.subject.id,
            roleId: role.id,
            source: 'manual',
          }),
        );
        return role;
      });
      const standaloneCampaign = await scoped({ membershipType: 'role', roleIds: [standalone.id] });
      assert.equal((await service.launch(tenant.id, f.users[2], standaloneCampaign.id)).count, 1);
      const standaloneReview = (await service.details(tenant.id, f.users[0], standaloneCampaign.id))
        .items[0];
      assert.deepEqual(standaloneReview.snapshot.entitlements, []);

      const [group] = await run<any[]>((m) =>
        m.query('INSERT INTO workgroups(tenant_id,name) VALUES($1,$2) RETURNING id', [
          tenant.id,
          'Review team',
        ]),
      );
      const target = { reviewerWorkgroupId: group.id };
      const reviewerOptions = await service.reviewerOptions(
        tenant.id,
        f.users[0],
        standaloneCampaign.id,
        standaloneReview.id,
        'workgroup',
        'Review team',
      );
      assert.ok(reviewerOptions.items.some((option: any) => option.id === group.id));
      await assert.rejects(
        service.reviewerOptions(tenant.id, f.users[1], standaloneCampaign.id, standaloneReview.id),
        /current assigned reviewer/,
      );

      assert.equal(
        (
          await service.reassignmentPreview(
            tenant.id,
            f.users[2],
            standaloneCampaign.id,
            standaloneReview.id,
            target,
          )
        ).canAssign,
        false,
      );
      await run((m) =>
        m.query(
          'INSERT INTO workgroup_members(tenant_id,workgroup_id,identity_id) VALUES($1,$2,$3),($1,$2,$4),($1,$2,$5)',
          [tenant.id, group.id, f.reviewer.id, f.outsider.id, f.subject.id],
        ),
      );
      const preview = await service.reassignmentPreview(
        tenant.id,
        f.users[2],
        standaloneCampaign.id,
        standaloneReview.id,
        target,
      );
      assert.equal(preview.eligibleCount, 2, 'the subject is excluded');
      await assert.rejects(
        service.reassign(tenant.id, f.users[1], standaloneCampaign.id, standaloneReview.id, {
          ...target,
          comment: 'Cover leave',
          version: standaloneReview.version,
        }),
        /current assigned reviewer/,
      );
      await service.reassign(tenant.id, f.users[0], standaloneCampaign.id, standaloneReview.id, {
        ...target,
        comment: 'Cover leave',
        version: standaloneReview.version,
      });
      const shared = (await service.details(tenant.id, f.users[2], standaloneCampaign.id)).items[0];
      assert.equal(shared.reviewer_identity_id, null);
      assert.equal(shared.reviewer_workgroup_name, 'Review team');
      assert.equal(shared.reviewer_available, true);
      for (const user of [f.users[0], f.users[2]])
        assert.ok(
          (await service.reviewQueue(tenant.id, user)).items.some((i: any) => i.id === shared.id),
        );
      assert.ok(
        !(await service.reviewQueue(tenant.id, f.users[1])).items.some(
          (i: any) => i.id === shared.id,
        ),
      );
      await run((m) =>
        m.query(
          'DELETE FROM workgroup_members WHERE tenant_id=$1 AND workgroup_id=$2 AND identity_id=$3',
          [tenant.id, group.id, f.reviewer.id],
        ),
      );
      await assert.rejects(
        service.decide(tenant.id, f.users[0], standaloneCampaign.id, shared.id, {
          decision: 'keep',
          version: shared.version,
        }),
        /assigned independent reviewer/,
      );
      await run((m) =>
        m.query(
          'INSERT INTO workgroup_members(tenant_id,workgroup_id,identity_id) VALUES($1,$2,$3)',
          [tenant.id, group.id, f.reviewer.id],
        ),
      );
      const results = await Promise.allSettled(
        [f.users[0], f.users[2]].map((user) =>
          service.decide(tenant.id, user, standaloneCampaign.id, shared.id, {
            decision: 'keep',
            version: shared.version,
          }),
        ),
      );
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      const completed = (await service.details(tenant.id, f.users[2], standaloneCampaign.id))
        .items[0];
      assert.equal(completed.decision_workgroup_name, 'Review team');
      await run((m) =>
        m.query('DELETE FROM workgroup_members WHERE tenant_id=$1 AND workgroup_id=$2', [
          tenant.id,
          group.id,
        ]),
      );
      const decider = completed.decision_reviewer_id === f.reviewer.id ? f.users[0] : f.users[2];
      assert.ok(
        (await service.reviewQueue(tenant.id, decider, 'reviewed')).items.some(
          (i: any) => i.id === shared.id,
        ),
      );
      assert.match(
        (await service.export(tenant.id, f.users[2], standaloneCampaign.id)).csv,
        /Review team/,
      );
      await assert.rejects(
        service.reassign(tenant.id, f.users[2], standaloneCampaign.id, shared.id, {
          reviewerIdentityId: f.reviewer.id,
          comment: 'Too late',
          version: completed.version,
        }),
        /Review changed/,
      );
      const restarted = new Certifications(context, db);
      assert.equal(
        (await restarted.details(tenant.id, f.users[2], campaign.id)).campaign.status,
        'closed',
      );
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  },
);
