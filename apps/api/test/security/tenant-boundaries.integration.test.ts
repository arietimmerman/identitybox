import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { DomainInvoker } from '../../src/interfaces/api/domain-invoker.service';
import { AccessRequests } from '../../src/modules/access-requests/access-requests.service';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { TenantAdminGuard } from '../../src/modules/authentication/tenant-admin.guard';
import { createTenant } from '../../src/modules/tenants/tenant-create';
import { TenantContext } from '../../src/platform/database/tenant-context';

test(
  'tenant boundaries cover owners, users, every API operation and every accessible tenant table',
  {
    skip: !process.env.TEST_ADMIN_DATABASE_URL || !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const { adminSource, databaseOptions } = await import(
      '../../src/platform/database/data-source'
    );
    const { createApp } = await import('../../src/main');
    const admin = await adminSource().initialize();
    const db = await new DataSource(databaseOptions()).initialize();
    let app: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      await admin.runMigrations({ transaction: 'all' });
      const context = new TenantContext(db);
      await context.onModuleInit();
      await assert.rejects(new TenantContext(admin).onModuleInit(), /unprivileged role/);
      await admin.query('CREATE TABLE tenant_security_probe(tenant_id uuid)');
      try {
        await admin.query('GRANT SELECT ON tenant_security_probe TO identitybox_app');
        await assert.rejects(context.onModuleInit(), /enforced tenant RLS/);
      } finally {
        await admin.query('DROP TABLE tenant_security_probe');
      }
      const email = `owner-${randomUUID()}@example.test`;
      const tenants = await Promise.all(
        [email, email, `other-${randomUUID()}@example.test`].map((owner) =>
          createTenant(admin, `Security ${randomUUID()}`, owner),
        ),
      );
      const owners: { id: string }[] = [];
      for (const tenant of tenants) {
        const [owner] = await admin.query('SELECT id FROM users WHERE tenant_id=$1', [tenant.id]);
        owners.push(owner);
      }
      const [person] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Ordinary user') RETURNING id",
        [tenants[0].id],
      );
      const [user] = await admin.query(
        'INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3) RETURNING id',
        [tenants[0].id, `user-${randomUUID()}@example.test`, person.id],
      );
      await admin.query(
        `INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
      SELECT tenant_id,$2,id FROM platform_permissions WHERE tenant_id=$1 AND capability='platform.login'`,
        [tenants[0].id, user.id],
      );
      const auth = new AuthService(context);
      const issue = (tenant: string, actor: string) =>
        context.run(tenant, undefined, (m) => auth.issue(m, tenant, actor, 'session'), actor);
      const tokens = await Promise.all(tenants.map((tenant, i) => issue(tenant.id, owners[i].id)));
      const userToken = await issue(tenants[0].id, user.id);
      app = await createApp();
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const [ownerPerson] = await admin.query('SELECT identity_id FROM users WHERE id=$1', [
        owners[0].id,
      ]);
      const [otherPerson] = await admin.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Other recipient') RETURNING id",
        [tenants[0].id],
      );
      const [role] = await admin.query(
        "INSERT INTO roles(tenant_id,name) VALUES($1,'Security role') RETURNING id",
        [tenants[0].id],
      );
      const [workflow] = await admin.query(
        "INSERT INTO access_workflows(tenant_id,name,steps) VALUES($1,'Security workflow','[]') RETURNING id",
        [tenants[0].id],
      );
      const [accessRequest] = await admin.query(
        'INSERT INTO access_requests(tenant_id,requester_identity_id) VALUES($1,$2) RETURNING id',
        [tenants[0].id, ownerPerson.identity_id],
      );
      const itemIds: string[] = [];
      for (const recipient of [person.id, otherPerson.id]) {
        const [item] = await admin.query(
          `INSERT INTO access_request_items(tenant_id,request_id,identity_id,target_role_id,workflow_id,workflow_steps)
        VALUES($1,$2,$3,$4,$5,'[]') RETURNING id`,
          [tenants[0].id, accessRequest.id, recipient, role.id, workflow.id],
        );
        itemIds.push(item.id);
        await admin.query(
          `INSERT INTO access_approvals(tenant_id,item_id,step_index,approver_identity_id,comment)
        VALUES($1,$2,0,$3,$4)`,
          [tenants[0].id, item.id, ownerPerson.identity_id, `Private review for ${recipient}`],
        );
      }
      const [approvalLink] = await admin.query(
        'SELECT id FROM access_approvals WHERE tenant_id=$1 AND item_id=$2',
        [tenants[0].id, itemIds[0]],
      );
      const approvalUrl = `${base}/api/v1/access-requests/approvals/${approvalLink.id}`;
      const deniedApproval = await fetch(approvalUrl, {
        headers: { 'x-tenant-id': tenants[0].id, authorization: `Bearer ${userToken}` },
      });
      assert.equal(deniedApproval.status, 403);
      assert.match(((await deniedApproval.json()) as any).message, /do not have access/);
      // Give the item to an ordinary approver; the owner must retain administrator read access.
      await admin.query(
        'UPDATE access_approvals SET approver_identity_id=$1 WHERE tenant_id=$2 AND id=$3',
        [person.id, tenants[0].id, approvalLink.id],
      );
      for (const token of [tokens[0], userToken]) {
        const response = await fetch(approvalUrl, {
          headers: { 'x-tenant-id': tenants[0].id, authorization: `Bearer ${token}` },
        });
        assert.equal(response.status, 200);
        const body: any = await response.json();
        assert.deepEqual(
          body.items.map((entry: any) => entry.id),
          [itemIds[0]],
        );
        assert.equal(body.canDecide, false); // Waiting records are inspectable, not actionable.
      }
      const foreignApproval = await fetch(approvalUrl, {
        headers: { 'x-tenant-id': tenants[1].id, authorization: `Bearer ${tokens[1]}` },
      });
      assert.equal(foreignApproval.status, 404);
      const requests = app.get(AccessRequests);
      const detail = (identity: string, isAdmin = false) =>
        context.run(tenants[0].id, undefined, (m) =>
          requests.detail(m, tenants[0].id, accessRequest.id, identity, isAdmin),
        );
      const recipientView = await detail(person.id);
      assert.deepEqual(
        recipientView.items.map((item) => item.id),
        [itemIds[0]],
      );
      assert.equal(JSON.stringify(recipientView).includes(otherPerson.id), false);
      assert.equal((await detail(ownerPerson.identity_id)).items.length, 2);
      assert.equal((await detail('', true)).items.length, 2);
      await assert.rejects(detail(randomUUID()), /Access request not found/);
      const recipientResponse = await fetch(`${base}/api/v1/access-requests/${accessRequest.id}`, {
        headers: { 'x-tenant-id': tenants[0].id, authorization: `Bearer ${userToken}` },
      });
      assert.equal(recipientResponse.status, 200);
      assert.deepEqual(
        ((await recipientResponse.json()) as any).items.map((item: any) => item.id),
        [itemIds[0]],
      );
      const request = (tenant: string, token: string) =>
        ({
          headers: { 'x-tenant-id': tenant, authorization: `Bearer ${token}` },
        }) as any;
      const invoker = app.get(DomainInvoker);
      const selfService: Record<string, string[]> = {
        WorkspaceController: ['current', 'connection', 'me', 'connections', 'disconnect'],
        AccessibleObjectsController: ['list', 'detail'],
        AccessRequestsController: [
          'removable',
          'catalog',
          'catalogPage',
          'identities',
          'identityOption',
          'submit',
          'mine',
          'formTasks',
          'submitForm',
          'approvals',
          'approvalDetail',
          'approvalQueue',
          'approvalHistory',
          'approvalRole',
          'notifications',
          'detail',
          'cancel',
          'decision',
        ],
        FulfillmentController: [
          'list',
          'queue',
          'applications',
          'detail',
          'entitlements',
          'attest',
          'verify',
        ],
        CertificationsController: [
          'reviews',
          'list',
          'details',
          'decide',
          'reviewerOptions',
          'reviewerOption',
          'reassignmentPreview',
          'reassign',
        ],
      };
      for (const binding of invoker.bindings) {
        const fn = binding.controller.prototype[binding.handler];
        const guards = binding.operation
          ? [AuthGuard, TenantAdminGuard]
          : [
              ...(Reflect.getMetadata(GUARDS_METADATA, binding.controller) ?? []),
              ...(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []),
            ];
        assert.ok(guards.includes(AuthGuard), `${binding.name} requires authentication`);
        if (!selfService[binding.controller.name]?.includes(binding.handler))
          assert.ok(
            guards.includes(TenantAdminGuard),
            `${binding.name} requires tenant administration`,
          );
        await assert.rejects(
          invoker.authorize(binding, request(tenants[2].id, tokens[0])),
          { status: 401 },
          `${binding.name} rejects another tenant's owner session`,
        );
        await assert.rejects(
          invoker.authorize(binding, request(tenants[1].id, userToken)),
          { status: 401 },
          `${binding.name} rejects another tenant's ordinary user session`,
        );
        if (guards.includes(TenantAdminGuard)) {
          await assert.rejects(
            invoker.authorize(binding, request(tenants[0].id, userToken)),
            { status: 403 },
            `${binding.name} rejects an ordinary user`,
          );
        }
      }
      for (let i = 0; i < 2; i++) {
        const response = await fetch(`${base}/api/v1/tenant`, {
          headers: request(tenants[i].id, tokens[i]).headers,
        });
        assert.equal(response.status, 200);
        assert.equal(((await response.json()) as any).id, tenants[i].id);
      }
      for (const token of [tokens[0], tokens[1], userToken]) {
        const response = await fetch(`${base}/api/v1/tenant`, {
          headers: request(tenants[2].id, token).headers,
        });
        assert.equal(response.status, 401);
      }
      for (const [token, expectedStatus] of [
        [tokens[0], 200],
        [userToken, 403],
      ] as const) {
        const client = new Client({ name: 'tenant-security', version: '1.0.0' });
        try {
          await client.connect(
            new StreamableHTTPClientTransport(new URL('/mcp', base), {
              requestInit: { headers: request(tenants[0].id, token).headers },
            }),
          );
          const result = await client.callTool({
            name: 'api_request',
            arguments: {
              method: 'GET',
              path: '/api/v1/roles/directory',
            },
          });
          assert.equal((result.structuredContent as any).status, expectedStatus);
        } finally {
          await client.close();
        }
      }
      const foreignMcp = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: request(tenants[2].id, tokens[0]).headers,
      });
      assert.equal(foreignMcp.status, 401);
      // RLS must protect unqualified reads, including audit/history, independently of service filters.
      const tables: { name: string }[] = await db.query(`SELECT c.relname AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v')
      AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped)
      AND has_table_privilege(current_user,c.oid,'SELECT')`);
      assert.ok(tables.length > 40);
      for (const { name } of tables) {
        const table = '"' + name.replace(/"/g, '""') + '"';
        assert.deepEqual(
          await db.query(`SELECT tenant_id FROM ${table} LIMIT 1`),
          [],
          `${name} fails closed without context`,
        );
        await context.run(tenants[0].id, undefined, async (m) => {
          assert.deepEqual(
            await m.query(`SELECT tenant_id FROM ${table} WHERE tenant_id<>$1 LIMIT 1`, [
              tenants[0].id,
            ]),
            [],
            `${name} hides other tenants`,
          );
        });
      }
      t.diagnostic(
        `Checked ${invoker.bindings.length} API operations and ${tables.length} tenant tables/views`,
      );
      // Revocation applies to an existing session on its next request.
      await admin.query('DELETE FROM platform_memberships WHERE tenant_id=$1 AND user_id=$2', [
        tenants[0].id,
        user.id,
      ]);
      await assert.rejects(auth.validateSession(tenants[0].id, `Bearer ${userToken}`), {
        status: 401,
      });
    } finally {
      await app?.close();
      await db.destroy();
      await admin.destroy();
    }
  },
);
