import { hostingRoutes } from '../hosting/hosting-routing';
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { AuthService } from '../authentication/auth.service';

@Injectable()
export class TenantForks {
  constructor(
    private readonly source: DataSource,
    private readonly context: TenantContext,
    private readonly auth: AuthService,
  ) {}
  create(tenant: string, actor: string, name: string, key: string) {
    if (process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE)
      throw new BadRequestException(
        'Creating forks from pinned production hosting is not supported yet',
      );
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [job] = await m.query('SELECT request_tenant_fork($1,$2,$3,$4) AS id', [
          tenant,
          actor,
          name,
          key,
        ]);
        return job;
      },
      actor,
    );
  }
  list(tenant: string, actor: string, offset: number) {
    return this.context.run(
      tenant,
      undefined,
      (m) =>
        m.query(
          `SELECT id,name,status,error,destination_id AS "tenantId",created_at AS "createdAt",finished_at AS "finishedAt"
      FROM tenant_forks WHERE tenant_id=$1 AND creator_id=$2 ORDER BY created_at DESC,id LIMIT 25 OFFSET $3`,
          [tenant, actor, offset],
        ),
      actor,
    );
  }
  async open(tenant: string, actor: string, id: string) {
    const job = await this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [row] = await m.query(
          "SELECT destination_id,destination_user_id,manager_id FROM tenant_forks WHERE tenant_id=$1 AND creator_id=$2 AND id=$3 AND status='ready'",
          [tenant, actor, id],
        );
        if (!row) throw new NotFoundException('Fork is not available');
        return row;
      },
      actor,
    );
    const destination = hostingRoutes()[job.destination_id];
    if (destination) {
      if (destination.state !== 'ready')
        throw new BadRequestException('Tenant deployment is under maintenance');
      const response = await fetch(`http://127.0.0.1:${destination.port}/auth/hosting/open`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', 'X-Hosting-Token': destination.token },
        body: JSON.stringify({ tenantId: job.destination_id, managerId: job.manager_id }),
      });
      if (!response.ok)
        throw new NotFoundException('Fork is unavailable or login access is disabled');
      const session = await response.json();
      return { tenantId: job.destination_id, token: session.token };
    }
    return this.context.run(
      job.destination_id,
      undefined,
      async (m) => ({
        tenantId: job.destination_id,
        token: await this.auth.issue(m, job.destination_id, job.destination_user_id, 'session'),
      }),
      job.destination_user_id,
    );
  }
  capabilities(tenant: string, actor: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [row] = await m.query('SELECT can_publish_demo($1) AS "canPublishDemo"', [actor]);
        return {
          ...row,
          canPublishDemo:
            !(process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE) &&
            row.canPublishDemo,
          dedicatedHosting: Boolean(
            process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE,
          ),
        };
      },
      actor,
    );
  }
  mode(tenant: string, actor: string, mode: string) {
    if (process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE)
      throw new BadRequestException('Pinned production hosting must remain private production');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [row] = await m.query('SELECT change_tenant_mode($1,$2,$3) AS mode', [
          tenant,
          actor,
          mode,
        ]);
        return row;
      },
      actor,
    );
  }
  grantAccess(tenant: string, actor: string, identityId: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        await m.query('SELECT grant_fork_login($1,$2,$3)', [tenant, actor, identityId]);
        return { granted: true };
      },
      actor,
    );
  }
  delete(tenant: string, actor: string, name: string) {
    if (process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE)
      throw new BadRequestException('An operator must retire pinned production hosting');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        await m.query('SELECT request_fork_deletion($1,$2,$3)', [tenant, actor, name]);
        return { status: 'deleting' };
      },
      actor,
    );
  }
  purge() {
    return this.source.transaction((m) => m.query('SELECT purge_next_tenant_fork()'));
  }
  async drain() {
    const [job] = await this.source.query('SELECT * FROM claim_tenant_fork()');
    if (!job) return null;
    return this.source.transaction('REPEATABLE READ', async (m) => {
      await m.query("SET LOCAL statement_timeout='30min'");
      const [row] = await m.query('SELECT copy_tenant_fork($1,$2) AS id', [job.id, job.token]);
      return row;
    });
  }
}
