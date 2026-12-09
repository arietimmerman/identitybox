import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { readPath } from '../../platform/transforms/core';
import { TransformService } from '../../platform/transforms/service';
import { validateIdentityAttributes } from '../identities/identity-attributes';
import {
  IdentityAttributeDefinition,
  IdentityAttributeMapping,
  IdentityType,
} from '../identities/identity-configuration.entities';
import { validateIdentityOwnership } from '../identities/identity-ownership';
import { Identity } from '../identities/identity.entity';
import { Account } from './account.entities';
import { Application } from './application.entity';
import { SourceAccount } from './connectors/connector.types';

export type { AuthoritativeSourceConfig } from './authoritative-source.types';

export { validateAuthoritativeSource } from './authoritative-source.config';

@Injectable()
export class AuthoritativeSources {
  constructor() {}
  async prepare(
    tenant: string,
    actor: string,
    app: Application,
    accounts: SourceAccount[],
    mapping: IdentityAttributeMapping | null,
  ) {
    const config = app.authoritativeSource;
    if (!config) return null;
    const records: {
      externalId: string;
      displayName: string;
      email: string | null;
      status?: string;
      attributes: Record<string, unknown>;
    }[] = [];
    const transforms = new TransformService();
    const selected = accounts.filter(
      (a) => (a.accountType ?? 'user') === (config.accountType ?? 'user'),
    );
    const mapped: Record<string, Record<string, unknown>> = {};
    if (mapping)
      for (let start = 0; start < selected.length; start += 100) {
        const batch = selected.slice(start, start + 100);
        Object.assign(
          mapped,
          await transforms.evaluateBatch(
            tenant,
            actor,
            batch.map((account, index) => ({
              id: String(start + index),
              attributes: account.attributes,
            })),
            mapping.rules,
          ),
        );
      }
    for (const [index, account] of selected.entries()) {
      const displayName = readPath(account.attributes, config.displayNamePath);
      const email = readPath(account.attributes, config.emailPath);
      if (
        typeof displayName !== 'string' ||
        !displayName.trim() ||
        (email !== null && email !== undefined && typeof email !== 'string')
      )
        throw new BadRequestException(
          'HR source requires a display name and a text or empty email',
        );
      const status = config.statusPath
        ? readPath(account.attributes, config.statusPath)
        : undefined;
      if (
        status !== undefined &&
        status !== null &&
        (typeof status !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(status))
      )
        throw new BadRequestException('HR identity status must be a lowercase status key');
      records.push({
        externalId: account.externalId,
        displayName: displayName.trim(),
        email: email || null,
        ...(typeof status === 'string' ? { status } : {}),
        attributes: mapped[String(index)] ?? {},
      });
    }
    return { mappingVersion: mapping?.version, records };
  }
  async apply(
    m: EntityManager,
    tenant: string,
    app: Application,
    prepared: Awaited<ReturnType<AuthoritativeSources['prepare']>>,
  ) {
    if (!prepared || !app.authoritativeSource) return { created: 0, updated: 0 };
    const kind = app.authoritativeSource.identityType;
    // Coordinate with schema and source-mapping edits.
    const identityType = await m.findOne(IdentityType, {
      where: { tenantId: tenant, key: kind },
      lock: { mode: 'pessimistic_write' },
    });
    if (!identityType) throw new BadRequestException('Identity type not found');
    const mapping = await m.findOneBy(IdentityAttributeMapping, {
      tenantId: tenant,
      applicationId: app.id,
      identityType: kind,
    });
    if (mapping?.version !== prepared.mappingVersion)
      throw new ConflictException('Source mapping changed; retry import');
    const definitions = await m.findBy(IdentityAttributeDefinition, {
      tenantId: tenant,
      identityType: kind,
    });
    let created = 0,
      updated = 0;
    for (const record of prepared.records) {
      if (record.status && !identityType.statuses.includes(record.status))
        throw new BadRequestException(
          `HR source uses status ${record.status}, which is not configured for this identity type`,
        );
      const account = await m.findOneOrFail(Account, {
        where: {
          tenantId: tenant,
          applicationId: app.id,
          accountType: app.authoritativeSource.accountType ?? 'user',
          externalId: record.externalId,
        },
        lock: { mode: 'pessimistic_write' },
      });
      let identity = await m.findOne(Identity, {
        where: {
          tenantId: tenant,
          source: app.id,
          sourceAccountType: app.authoritativeSource.accountType ?? 'user',
          externalId: record.externalId,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (account.identityId && account.identityId !== identity?.id)
        throw new ConflictException(
          'HR account is already linked to an identity owned by another source',
        );
      if (identity && identity.kind !== kind)
        throw new ConflictException('Existing source identity has a different type');
      const attributes = { ...identity?.attributes, ...record.attributes };
      validateIdentityAttributes(attributes, definitions);
      if (identity) updated++;
      else created++;
      const owners = {
        ownerIdentityId:
          app.authoritativeSource.ownerIdentityId ?? identity?.ownerIdentityId ?? null,
        ownerWorkgroupId:
          app.authoritativeSource.ownerWorkgroupId ?? identity?.ownerWorkgroupId ?? null,
      };
      if (app.authoritativeSource.ownerIdentityId) owners.ownerWorkgroupId = null;
      if (app.authoritativeSource.ownerWorkgroupId) owners.ownerIdentityId = null;
      await validateIdentityOwnership(m, tenant, { ...identity, ...owners, kind }, identityType);
      identity = await m.save(
        Identity,
        m.create(Identity, {
          ...identity,
          tenantId: tenant,
          source: app.id,
          sourceAccountType: app.authoritativeSource.accountType ?? 'user',
          ...owners,
          kind,
          ...record,
          status: record.status ?? identity?.status ?? 'active',
          attributes,
        }),
      );
      await m.query('SELECT onboard_identity_login($1,$2)', [tenant, identity.id]);
      if (!account.identityId)
        await m.update(Account, { tenantId: tenant, id: account.id }, { identityId: identity.id });
    }
    return { created, updated };
  }
}
