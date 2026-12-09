import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager, In, IsNull } from 'typeorm';
import { accountKey, type ApplicationObjectTypes } from '../../contracts/application-object-types';
import { AttributeMapping, readPath, RUNTIME_VERSION } from '../../platform/transforms/core';
import { TransformService } from '../../platform/transforms/service';
import { Identity } from '../identities/identity.entity';
import { Account } from './account.entities';
import { SourceAccount } from './connectors/connector.types';
import { CorrelationConfig, CorrelationRule } from './correlation.types';

export {
  accountFields,
  identityFields,
  scriptRule,
  validateCorrelation,
  validPath,
} from './correlation.config';
export type { CorrelationConfig } from './correlation.types';

export type Key = string | number | boolean | null;

import { validateCorrelation } from './correlation.config';

export function correlationKey(value: unknown): Key {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim()))
    return null;
  if (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return value;
  throw new BadRequestException('Correlation must produce a string, number, boolean or null');
}

@Injectable()
export class Correlations {
  constructor(private readonly transforms: TransformService) {}
  async keys(
    tenant: string,
    actor: string,
    config: CorrelationConfig,
    accounts: SourceAccount[],
  ): Promise<Map<string, Key> | Map<string, Key>[]> {
    validateCorrelation(config);
    if (config.mode !== 'rules') return this.ruleKeys(tenant, actor, config, accounts);
    const results: Map<string, Key>[] = [];
    for (const rule of config.rules)
      results.push(await this.ruleKeys(tenant, actor, rule, accounts));
    return results;
  }
  async ruleKeys(
    tenant: string,
    actor: string,
    config: CorrelationRule | { mode: 'disabled' },
    accounts: SourceAccount[],
  ): Promise<Map<string, Key>> {
    validateCorrelation(config);
    const keys = new Map<string, Key>();
    if (config.mode === 'disabled') return keys;
    if (config.mode === 'attribute') {
      for (const account of accounts)
        keys.set(accountKey(account), correlationKey(readPath(account, config.accountPath)));
      return keys;
    }
    // Reuse the isolated runtime; never execute customer code in the API process.
    // Bound batches by input bytes and rule count (the runner also bounds output).
    const rule: AttributeMapping = {
      target: 'key',
      sourcePath: ['account'],
      missing: 'clear',
      transforms: [
        {
          op: 'javascript',
          code: `const account = value; ${config.code}`,
          runtime: RUNTIME_VERSION,
        },
      ],
    };
    for (let start = 0; start < accounts.length; start += 100) {
      const batch = accounts.slice(start, start + 100);
      const mapped = await this.transforms.evaluateBatch(
        tenant,
        actor,
        batch.map((account, index) => ({ id: String(index), attributes: { account } })),
        [rule],
      );
      batch.forEach((account, index) =>
        keys.set(accountKey(account), correlationKey(mapped[String(index)]?.key ?? null)),
      );
    }
    return keys;
  }
  async apply(
    m: EntityManager,
    tenant: string,
    applicationId: string,
    config: CorrelationConfig,
    keys: Map<string, Key> | Map<string, Key>[],
    types?: ApplicationObjectTypes,
  ) {
    validateCorrelation(config);
    const rules =
      config.mode === 'rules' ? config.rules : config.mode === 'disabled' ? [] : [config];
    const batches = Array.isArray(keys) ? keys : [keys];
    const terminal = new Set<string>();
    let linked = 0,
      ambiguous = 0;
    const considered = new Set<string>();
    for (let index = 0; index < rules.length; index++) {
      for (const type of types?.accounts ?? [undefined]) {
        const scoped = type
          ? new Map([...batches[index]].filter(([key]) => JSON.parse(key)[0] === type.key))
          : batches[index];
        const result = await this.applyRule(
          m,
          tenant,
          applicationId,
          rules[index],
          scoped,
          terminal,
          considered,
          type?.identityTypes,
        );
        linked += result.linked;
        ambiguous += result.ambiguous;
      }
    }
    return { linked, ambiguous, unmatched: considered.size - terminal.size };
  }
  private async applyRule(
    m: EntityManager,
    tenant: string,
    applicationId: string,
    config: CorrelationRule,
    keys: Map<string, Key>,
    terminal: Set<string>,
    considered: Set<string>,
    identityTypes?: string[],
  ) {
    if (!keys.size) return { linked: 0, unmatched: 0, ambiguous: 0 };
    const accounts = await m.find(Account, {
      where: [...keys.keys()].map((key) => {
        const [accountType, externalId] = JSON.parse(key) as [string, string];
        return { tenantId: tenant, applicationId, identityId: IsNull(), accountType, externalId };
      }),
      select: { id: true, externalId: true, accountType: true },
    });
    const ignoreCase = config.mode === 'attribute' && config.ignoreCase;
    const normalized = (key: Key) =>
      JSON.stringify(ignoreCase && typeof key === 'string' ? key.toLowerCase() : key);
    const byKey = new Map<string, string[]>();
    let unmatched = 0,
      ambiguous = 0,
      linked = 0;
    for (const account of accounts) {
      if (!keys.has(accountKey(account)) || terminal.has(account.id)) continue;
      considered.add(account.id);
      const key = keys.get(accountKey(account))!;
      if (key === null) {
        unmatched++;
        continue;
      }
      const encoded = normalized(key);
      byKey.set(encoded, [...(byKey.get(encoded) ?? []), account.id]);
    }
    const matchKeys = [...byKey.keys()];
    // Only approved scalar columns or parameterized JSON paths can enter the expression.
    const path = config.identityPath;
    const expression =
      path[0] === 'attributes'
        ? '(identity.attributes #> CAST(:path AS text[]))'
        : `to_jsonb(identity.${path[0]})`;
    const match = ignoreCase
      ? `(CASE WHEN jsonb_typeof(${expression}) = 'string' THEN to_jsonb(lower(${expression} #>> '{}')) ELSE ${expression} END)`
      : expression;
    for (let start = 0; start < matchKeys.length; start += 500) {
      const chunk = matchKeys.slice(start, start + 500);
      const candidates = await m
        .createQueryBuilder(Identity, 'identity')
        .select('min(identity.id::text)', 'id')
        .addSelect('count(*)::int', 'count')
        .addSelect(`(${match})::text`, 'key')
        .where('identity.tenantId = :tenant', { tenant })
        .andWhere(identityTypes?.length ? 'identity.kind IN (:...identityTypes)' : '1=1', {
          identityTypes,
        })
        .andWhere(`${match} IN (${chunk.map((_, i) => `CAST(:key${i} AS jsonb)`).join(',')})`, {
          ...Object.fromEntries(chunk.map((key, i) => [`key${i}`, key])),
          path: path.slice(1),
        })
        .groupBy(match)
        .getRawMany<{ id: string; key: string; count: number }>();
      const matches = new Map<string, string[]>();
      for (const candidate of candidates) {
        const key = normalized(JSON.parse(candidate.key));
        matches.set(key, candidate.count > 1 ? [candidate.id, candidate.id] : [candidate.id]);
      }
      for (const key of chunk) {
        const ids = byKey.get(key)!,
          identities = matches.get(key) ?? [];
        if (identities.length === 0) {
          unmatched += ids.length;
          continue;
        }
        if (identities.length !== 1) {
          ambiguous += ids.length;
          ids.forEach((id) => terminal.add(id));
          continue;
        }
        const result = await m.update(
          Account,
          { tenantId: tenant, applicationId, id: In(ids), identityId: IsNull() },
          { identityId: identities[0] },
        );
        linked += result.affected ?? 0;
        ids.forEach((id) => terminal.add(id));
      }
    }
    return { linked, unmatched, ambiguous };
  }
}
