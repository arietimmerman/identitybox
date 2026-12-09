import { objectTypes, accountAcceptsIdentity } from '../../contracts/application-object-types';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { In } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { Identity } from '../identities/identity.entity';
import { Account } from './account.entities';
import { AccountEntitlementsQuery, AccountQuery, CorrelateAccount } from './accounts.dto';
import { Application } from './application.entity';

@Injectable()
export class Accounts {
  constructor(private readonly context: TenantContext) {}
  entitlements(
    tenantId: string,
    actor: string,
    accountId: string,
    filters: AccountEntitlementsQuery,
  ) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        if (!(await m.existsBy(Account, { tenantId, id: accountId })))
          throw new NotFoundException('Account not found');
        const search = '%' + (filters.search?.trim() ?? '').replace(/[!%_]/g, '!$&') + '%';
        const from = `FROM account_authorizations membership
        JOIN authorizations entitlement ON entitlement.tenant_id=membership.tenant_id AND entitlement.id=membership.authorization_id
        WHERE membership.tenant_id=$1 AND membership.account_id=$2 AND entitlement.name ILIKE $3 ESCAPE '!'`;
        const [count] = await m.query(`SELECT count(*)::int AS total ${from}`, [
          tenantId,
          accountId,
          search,
        ]);
        const items = await m.query(
          `SELECT entitlement.id,entitlement.name,entitlement.status,entitlement.privileged,membership.source,
        account_last_observed(membership.tenant_id,membership.account_id,membership.observed_at) AS "observedAt"
        ${from} ORDER BY lower(entitlement.name),entitlement.id LIMIT $4 OFFSET $5`,
          [tenantId, accountId, search, filters.limit, filters.offset],
        );
        return { items, total: count.total, offset: filters.offset, limit: filters.limit };
      },
      actor,
    );
  }
  list(tenantId: string, actor: string, filters: AccountQuery) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        const query = m
          .createQueryBuilder(Account, 'account')
          .leftJoin(
            Application,
            'application',
            'application.id = account.applicationId AND application.tenantId = account.tenantId',
          )
          .leftJoin(
            Identity,
            'identity',
            'identity.id = account.identityId AND identity.tenantId = account.tenantId',
          )
          .where('account.tenantId = :tenantId', { tenantId });
        if (filters.id) query.andWhere('account.id = :id', { id: filters.id });
        if (filters.search?.trim())
          query.andWhere(
            `(account.username ILIKE :search ESCAPE '!' OR account.externalId ILIKE :search ESCAPE '!' OR application.name ILIKE :search ESCAPE '!' OR identity.displayName ILIKE :search ESCAPE '!' OR identity.email ILIKE :search ESCAPE '!')`,
            { search: `%${filters.search.trim().replace(/[!%_]/g, '!$&')}%` },
          );
        if (filters.applicationId)
          query.andWhere('account.applicationId = :applicationId', {
            applicationId: filters.applicationId,
          });
        if (filters.identityId)
          query.andWhere('account.identityId = :identityId', { identityId: filters.identityId });
        if (filters.accountType)
          query.andWhere('account.accountType = :accountType', {
            accountType: filters.accountType,
          });
        if (filters.status) query.andWhere('account.status = :status', { status: filters.status });
        if (filters.correlation === 'manual')
          query.andWhere('account.manuallyCorrelated = :manual', { manual: true });
        else if (filters.correlation)
          query.andWhere(
            `account.identityId IS ${filters.correlation === 'linked' ? 'NOT ' : ''}NULL`,
          );
        const [accounts, total] = await query
          .orderBy('account.username', 'ASC')
          .addOrderBy('account.id', 'ASC')
          .skip(filters.offset)
          .take(filters.limit)
          .getManyAndCount();
        const applicationIds = [...new Set(accounts.map((a) => a.applicationId))];
        const identityIds = [
          ...new Set(accounts.flatMap((a) => (a.identityId ? [a.identityId] : []))),
        ];
        const applications = applicationIds.length
          ? await m.find(Application, {
              where: { tenantId, id: In(applicationIds) },
              select: { id: true, name: true, connectorConfig: true },
            })
          : [];
        const identities = identityIds.length
          ? await m.find(Identity, {
              where: { tenantId, id: In(identityIds) },
              select: { id: true, displayName: true, email: true },
            })
          : [];
        const filterApplication = filters.applicationId
          ? await m.findOneBy(Application, { tenantId, id: filters.applicationId })
          : null;
        return {
          typeOptions: filterApplication
            ? objectTypes(filterApplication.connectorConfig).accounts.map((t) => ({
                key: t.key,
                label: t.label,
              }))
            : [],
          items: accounts.map((account) => {
            const application = applications.find((a) => a.id === account.applicationId);
            return {
              ...account,
              accountTypeLabel:
                objectTypes(application?.connectorConfig ?? {}).accounts.find(
                  (t) => t.key === (account.accountType ?? 'user'),
                )?.label ?? account.accountType,
              application: application ? { id: application.id, name: application.name } : null,
              identity: identities.find((i) => i.id === account.identityId) ?? null,
            };
          }),
          total,
          offset: filters.offset,
          limit: filters.limit,
        };
      },
      actor,
    );
  }
  correlate(tenantId: string, actor: string, id: string, body: CorrelateAccount) {
    return this.context.run(
      tenantId,
      randomUUID(),
      async (m) => {
        const account = await m.findOne(Account, {
          where: { tenantId, id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!account) throw new NotFoundException('Account not found');
        if (account.version !== body.version)
          throw new ConflictException('Account changed; reload the accounts list before saving');
        if (body.identityId === null && !account.manuallyCorrelated)
          throw new ConflictException('Only manually correlated accounts can be reset');
        if (body.identityId !== null) {
          const identity = await m.findOneBy(Identity, { tenantId, id: body.identityId });
          if (!identity) throw new NotFoundException('Identity not found');
          const app = await m.findOneByOrFail(Application, { tenantId, id: account.applicationId });
          if (
            !accountAcceptsIdentity(
              app.connectorConfig,
              account.accountType ?? 'user',
              identity.kind,
            )
          )
            throw new BadRequestException(
              'This account type cannot represent the selected identity type',
            );
        }
        account.identityId = body.identityId;
        account.manuallyCorrelated = body.identityId !== null;
        return m.save(account);
      },
      actor,
    );
  }
}
