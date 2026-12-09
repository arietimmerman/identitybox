import { BadRequestException, ConflictException } from '@nestjs/common';
import { isEmail, isUUID } from 'class-validator';
import { EntityManager, QueryFailedError } from 'typeorm';
import {
  BasicConnector,
  ConnectorContext,
  ConnectorDefinition,
  ProvisionCommand,
} from '../../basic.connector';
import { definitionMetadata } from '../../connector-registration';
import { InventoryBatch } from '../../connector.types';
import { RemoteAction } from '../../remote-config';
import { manifest } from './manifest';

export const platformDefinition: ConnectorDefinition = definitionMetadata(manifest);

/** Trusted local target. Intended assignments and observed inventory remain separate. */
export class PlatformConnector extends BasicConnector {
  readonly definition = platformDefinition;
  constructor(private readonly context: ConnectorContext) {
    super();
  }
  get sourceIdentity() {
    return `platform:${this.context.tenant}`;
  }
  get provisioningMode(): 'remote' {
    return 'remote';
  }
  get provisioningDestination() {
    return this.sourceIdentity;
  }
  get canReadMembership() {
    return true;
  }
  supports(action: RemoteAction, accountType = 'user', entitlementType = 'group') {
    return (
      accountType === 'user' &&
      entitlementType === 'group' &&
      [
        'aggregate',
        'create',
        'update',
        'enable',
        'disable',
        'delete',
        'assign',
        'unassign',
      ].includes(action)
    );
  }
  private run<T>(work: (m: EntityManager) => Promise<T>) {
    if (!this.context.database)
      throw new BadRequestException('Platform connector requires a tenant database context');
    return this.context.database(work);
  }
  async *aggregate(): AsyncGenerator<InventoryBatch> {
    const tenant = this.context.tenant;
    let after = '';
    for (;;) {
      const rows = await this.run((m) =>
        m.query(
          `SELECT id,email,enabled,identity_id FROM users
        WHERE tenant_id=$1 AND ($2='' OR id>nullif($2,'')::uuid) ORDER BY id LIMIT 1000`,
          [tenant, after],
        ),
      );
      if (!rows.length) break;
      yield {
        accounts: rows.map(
          (u: { id: string; email: string; enabled: boolean; identity_id: string | null }) => ({
            externalId: u.id,
            username: u.email,
            status: u.enabled ? 'active' : 'disabled',
            attributes: { identityId: u.identity_id, platformEmail: u.email },
          }),
        ),
        authorizations: [],
        memberships: [],
      };
      after = rows[rows.length - 1].id;
    }
    after = '';
    for (;;) {
      const rows = await this.run((m) =>
        m.query(
          `SELECT a.external_id,a.name,a.kind FROM authorizations a
        WHERE a.tenant_id=$1 AND a.external_id>$2 AND (EXISTS(SELECT 1 FROM platform_permissions p WHERE p.tenant_id=a.tenant_id AND p.id=a.id)
          OR EXISTS(SELECT 1 FROM platform_workgroup_entitlements w WHERE w.tenant_id=a.tenant_id AND w.authorization_id=a.id))
        ORDER BY a.external_id LIMIT 1000`,
          [tenant, after],
        ),
      );
      if (!rows.length) break;
      yield {
        accounts: [],
        authorizations: rows.map((p: { external_id: string; name: string; kind: string }) => ({
          externalId: p.external_id,
          name: p.name,
          kind: p.kind,
          attributes: p.external_id.startsWith('workgroup:')
            ? { workgroupId: p.external_id.slice('workgroup:'.length) }
            : {},
        })),
        memberships: [],
      };
      after = rows[rows.length - 1].external_id;
    }
    let account = '',
      authorization = '';
    for (;;) {
      const rows = await this.run((m) =>
        m.query(
          `SELECT m.user_id::text AS account,a.external_id AS authorization FROM platform_entitlement_memberships($1) m
        JOIN authorizations a ON a.tenant_id=m.tenant_id AND a.id=m.authorization_id
        WHERE m.tenant_id=$1 AND (m.user_id::text,a.external_id)>($2,$3) ORDER BY m.user_id::text,a.external_id LIMIT 1000`,
          [tenant, account, authorization],
        ),
      );
      if (!rows.length) break;
      yield { accounts: [], authorizations: [], memberships: rows };
      ({ account, authorization } = rows[rows.length - 1]);
    }
  }
  async readMembership(accountId: string, entitlementId: string) {
    return this.run(
      async (m) =>
        (
          await m.query(
            `SELECT 1 FROM platform_entitlement_memberships($1) m JOIN authorizations a
      ON a.tenant_id=m.tenant_id AND a.id=m.authorization_id WHERE m.tenant_id=$1 AND m.user_id=$2 AND a.external_id=$3`,
            [this.context.tenant, accountId, entitlementId],
          )
        ).length > 0,
    );
  }
  async provision(command: ProvisionCommand): Promise<Record<string, unknown> | null> {
    if (!this.supports(command.action, command.accountType, command.entitlementType))
      throw new BadRequestException('Unsupported platform operation');
    // The durable worker supplies this binding from the governed identity, never from custom mappings.
    const identityId = command.attributes.platformIdentityId;
    if (command.action === 'create' && (typeof identityId !== 'string' || !isUUID(identityId)))
      throw new BadRequestException('A governed identity is required');
    await command.beforeSend?.();
    return this.run(async (m) => {
      const tenant = this.context.tenant;
      await m.query("SELECT pg_advisory_xact_lock(hashtextextended('platform-admin:'||$1,0))", [
        tenant,
      ]);
      if (command.action === 'create') {
        const email = command.attributes.platformEmail;
        if (typeof email !== 'string' || !isEmail(email) || email.length > 254)
          throw new BadRequestException('Platform account creation requires an identity email');
        const [identity] = await m.query(
          "SELECT id FROM identities WHERE tenant_id=$1 AND id=$2 AND status='active'",
          [tenant, identityId],
        );
        if (!identity) throw new BadRequestException('An active identity is required');
        const [existing] = await m.query(
          'SELECT id,identity_id FROM users WHERE tenant_id=$1 AND lower(email)=lower($2)',
          [tenant, email],
        );
        if (existing && existing.identity_id !== identityId)
          throw new ConflictException(
            'This login email belongs to another identity; resolve its account link first',
          );
        const [user] = await m.query(
          `INSERT INTO users(tenant_id,email,identity_id) VALUES($1,$2,$3)
          ON CONFLICT(tenant_id,identity_id) WHERE identity_id IS NOT NULL DO UPDATE SET enabled=true RETURNING id`,
          [tenant, email.toLowerCase(), identityId],
        );
        return { id: user.id };
      }
      if (!command.externalId || !isUUID(command.externalId))
        throw new BadRequestException('A platform account is required');
      const [user] = await m.query(
        'SELECT id,identity_id FROM users WHERE tenant_id=$1 AND id=$2',
        [tenant, command.externalId],
      );
      if (!user) throw new BadRequestException('Platform account not found');
      if (command.action === 'assign' || command.action === 'unassign') {
        if (command.entitlementId?.startsWith('workgroup:')) {
          const [workgroup] = await m.query(
            `SELECT w.workgroup_id FROM platform_workgroup_entitlements w JOIN authorizations a
            ON a.tenant_id=w.tenant_id AND a.id=w.authorization_id
            WHERE w.tenant_id=$1 AND a.external_id=$2
            AND ($3='unassign' OR a.status='active')`,
            [tenant, command.entitlementId, command.action],
          );
          if (!workgroup) throw new BadRequestException('Platform workgroup entitlement not found');
          if (!user.identity_id) throw new BadRequestException('A governed identity is required');
          // Serialize with the workgroup editor and invalidate stale membership editors.
          await m.query('SELECT id FROM workgroups WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [
            tenant,
            workgroup.workgroup_id,
          ]);
          const changed =
            command.action === 'assign'
              ? await m.query(
                  `INSERT INTO workgroup_members(tenant_id,workgroup_id,identity_id)
                VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`,
                  [tenant, workgroup.workgroup_id, user.identity_id],
                )
              : await m.query(
                  `DELETE FROM workgroup_members WHERE tenant_id=$1 AND workgroup_id=$2 AND identity_id=$3 RETURNING id`,
                  [tenant, workgroup.workgroup_id, user.identity_id],
                );
          // TypeORM returns [rows,count] for DELETE, and rows for INSERT.
          const count = command.action === 'assign' ? changed.length : changed[1];
          if (count)
            await m.query('UPDATE workgroups SET version=version+1 WHERE tenant_id=$1 AND id=$2', [
              tenant,
              workgroup.workgroup_id,
            ]);
          return { id: user.id };
        }
        const [permission] = await m.query(
          `SELECT p.id FROM platform_permissions p JOIN authorizations a
          ON a.tenant_id=p.tenant_id AND a.id=p.id WHERE p.tenant_id=$1 AND a.external_id=$2`,
          [tenant, command.entitlementId],
        );
        if (!permission) throw new BadRequestException('Platform entitlement not found');
        if (command.action === 'assign')
          await m.query(
            `INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
          VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,
            [tenant, user.id, permission.id],
          );
        else
          await m.query(
            'DELETE FROM platform_memberships WHERE tenant_id=$1 AND user_id=$2 AND permission_id=$3',
            [tenant, user.id, permission.id],
          );
        if (command.action === 'unassign')
          await m.query(
            'DELETE FROM auth_tokens WHERE tenant_id=$1 AND user_id=$2 AND NOT platform_user_enabled($1,$2)',
            [tenant, user.id],
          );
      } else {
        if (command.action === 'update' && typeof command.attributes.platformEmail === 'string') {
          const email = command.attributes.platformEmail.trim().toLowerCase();
          if (!isEmail(email) || email.length > 254)
            throw new BadRequestException(
              'Platform account update requires a valid identity email',
            );
          const [duplicate] = await m.query(
            'SELECT id FROM users WHERE tenant_id=$1 AND lower(email)=lower($2) AND id<>$3',
            [tenant, email, user.id],
          );
          if (duplicate)
            throw new ConflictException('This login email belongs to another identity');
          await m.query(
            'DELETE FROM auth_tokens WHERE tenant_id=$1 AND user_id=$2 AND EXISTS(SELECT 1 FROM users WHERE tenant_id=$1 AND id=$2 AND email<>$3)',
            [tenant, user.id, email],
          );
          await m.query('UPDATE users SET email=$3 WHERE tenant_id=$1 AND id=$2', [
            tenant,
            user.id,
            email,
          ]);
        }
        const enabled = command.action !== 'disable' && command.action !== 'delete';
        await m.query('UPDATE users SET enabled=$3 WHERE tenant_id=$1 AND id=$2', [
          tenant,
          user.id,
          enabled,
        ]);
        if (!enabled)
          await m.query('DELETE FROM auth_tokens WHERE tenant_id=$1 AND user_id=$2', [
            tenant,
            user.id,
          ]);
      }
      return { id: user.id };
    }).catch((error) => {
      if (
        error instanceof QueryFailedError &&
        error.driverError.code === '23514' &&
        error.message.includes('active platform administrator')
      )
        throw new BadRequestException('At least one active platform administrator is required');
      throw error;
    });
  }
}
