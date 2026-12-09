import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { hashToken } from '../../src/modules/authentication/auth.context';
import { domainFetch } from './api-test-client';

export async function createTestSession(admin: DataSource, tenant: string, isAdmin: boolean) {
  const [user] = await admin.query(
    'INSERT INTO users(tenant_id,email) VALUES($1,$2) RETURNING id',
    [tenant, `${randomUUID()}@example.test`],
  );
  await admin.transaction(async (m) => {
    await m.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
    const [application] = await m.query('SELECT initialize_platform_application($1,$2) AS id', [
      tenant,
      user.id,
    ]);
    const [current] = await m.query('SELECT identity_id FROM users WHERE id=$1', [user.id]);
    let identity = current.identity_id;
    if (!identity) {
      const [person] = await m.query(
        "INSERT INTO identities(tenant_id,display_name) VALUES($1,'Test login') RETURNING id",
        [tenant],
      );
      identity = person.id;
      await m.query('UPDATE users SET identity_id=$2 WHERE id=$1', [user.id, identity]);
      await m.query(
        "INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status) SELECT tenant_id,$2,identity_id,id::text,email,'active' FROM users WHERE id=$1",
        [user.id, application.id],
      );
    }
    await m.query(
      `INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
      SELECT $1,$2,id FROM platform_permissions WHERE tenant_id=$1 AND (capability='platform.login' OR ($3 AND capability='platform.admin')) ON CONFLICT DO NOTHING`,
      [tenant, user.id, isAdmin],
    );
  });
  const token = randomBytes(32).toString('base64url');
  await admin.query(
    "INSERT INTO auth_tokens(hash,tenant_id,user_id,kind,expires_at) VALUES($1,$2,$3,'session',now()+interval '1 hour')",
    [hashToken(token), tenant, user.id],
  );
  return { token, userId: user.id as string };
}
export function createApiTestClient(origin: string, defaultTenant: string, defaultToken: string) {
  return async (
    path: string,
    body?: unknown,
    method?: string,
    tenant = defaultTenant,
    token = defaultToken,
  ) => {
    const response = await domainFetch(`${origin}/api/${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        'X-Tenant-Id': tenant,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
}
