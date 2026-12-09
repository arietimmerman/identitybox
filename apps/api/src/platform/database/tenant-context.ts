import { tenantRuntime } from './tenant-runtime';
import { randomUUID } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  OnModuleInit,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { requestAttribution } from './request-attribution';
import { Tenant } from './tenant.entity';

@Injectable()
export class TenantContext implements OnModuleInit {
  constructor(private readonly source: DataSource) {}
  async onModuleInit() {
    const [role] = await this.source.query(`SELECT EXISTS (
      SELECT 1 FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER')
      AND (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
    ) AS unsafe`);
    if (role.unsafe)
      throw new Error(
        'DATABASE_URL must use an unprivileged role without RLS bypass or role administration',
      );
    const tables = await this.source.query(`SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND (c.relname='tenants' OR EXISTS(SELECT 1 FROM pg_attribute a
        WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped))
      AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
        OR pg_has_role(current_user,c.relowner,'MEMBER'))`);
    if (tables.length)
      throw new Error('DATABASE_URL requires enforced tenant RLS and must not own tenant tables');
  }
  // Transaction-local settings prevent context leaking through pooled connections.
  run<T>(
    tenantId: string,
    requestId: string | undefined,
    work: (manager: EntityManager) => Promise<T>,
    actor = 'auth:anonymous',
  ): Promise<T> {
    const attribution = requestAttribution.getStore();
    const impersonator =
      attribution?.tenantId === tenantId ? attribution.impersonatorId : undefined;
    const anonymousDemo = attribution?.tenantId === tenantId && attribution.anonymousDemo;
    return this.source.transaction(async (manager) => {
      if (anonymousDemo) await manager.query('SET TRANSACTION READ ONLY');
      await manager.query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor', $2, true), set_config('app.request_id', $3, true), set_config('app.impersonator_id', $4, true), set_config('app.oauth_client_id', $5, true)",
        [
          tenantId,
          anonymousDemo ? 'demo:anonymous' : actor,
          requestId ?? randomUUID(),
          impersonator ?? '',
          attribution?.tenantId === tenantId ? (attribution.oauthClientId ?? '') : '',
        ],
      );
      if (process.env.DEDICATED_TENANT_ID && process.env.DEDICATED_TENANT_ID !== tenantId)
        throw new NotFoundException('Tenant does not exist');
      const [runtime] = await manager.query('SELECT tenant_runtime_available($1) AS available', [
        tenantId,
      ]);
      if (!runtime.available)
        throw new ServiceUnavailableException('Tenant deployment is under maintenance');
      const tenant = await manager.findOneBy(Tenant, { id: tenantId });
      if (!tenant || (tenant.lifecycle ?? 'ready') !== 'ready')
        throw new NotFoundException('Tenant does not exist');
      if (anonymousDemo && tenant.mode !== 'demo')
        throw new ForbiddenException('This demo is no longer public');
      return tenantRuntime.run(
        {
          tenantId,
          mode: tenant.mode ?? 'production',
          credentialProviderLinks: tenant.credentialProviderLinks,
        },
        () => work(manager),
      );
    });
  }
}
