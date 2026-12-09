import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager, In, QueryFailedError } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { prepareRefreshRule, validateRefreshRules } from '../../platform/transforms/core';
import { refreshFailureMessage } from '../../platform/transforms/refresh-transform';
import { TransformService } from '../../platform/transforms/service';
import { Account } from '../applications/account.entities';
import { Application } from '../applications/application.entity';
import {
  AttributeMapping,
  RefreshRule,
  stampMappings,
  validateMappings,
} from '../applications/connectors/config';
import { Provisioning } from '../provisioning/provisioning.service';
import { AttributeSyncConfiguration } from './attribute-sync-configuration';
import { validateIdentityAttributes } from './identity-attributes';
import {
  DefinitionBody,
  RefreshPlanBody,
  RulesBody,
  SourcesBody,
  TestSourceBody,
  TypeBody,
  UpdateDefinitionBody,
} from './identity-configuration.dto';
import {
  IdentityAttributeDefinition,
  IdentityAttributeMapping,
  IdentityAttributeRefreshPlan,
  IdentityType,
} from './identity-configuration.entities';
import { findIdentityType } from './identity-configuration.queries';
import { IdentityRefreshTask } from './identity-refresh-task.entity';
import { Identity } from './identity.entity';

@Injectable()
export class IdentityConfiguration {
  constructor(
    private readonly context: TenantContext,
    private readonly transforms: TransformService,
    private readonly provisioning: Provisioning,
  ) {
    this.attributeSync = new AttributeSyncConfiguration(context, transforms, provisioning);
  }
  private readonly attributeSync: AttributeSyncConfiguration;
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  type = findIdentityType;
  async application(m: EntityManager, tenant: string, id: string) {
    if (!(await m.existsBy(Application, { tenantId: tenant, id })))
      throw new NotFoundException('Application not found');
  }
  private async enqueueProvisioning(
    m: EntityManager,
    tenant: string,
    identity: Identity,
    origin: import('../provisioning/provisioning-origin').ProvisioningOrigin,
  ) {
    const apps = await m.find(Application, { where: { tenantId: tenant, status: 'active' } });
    for (const app of apps) {
      await this.provisioning.queueIn(m, tenant, app, identity, origin);
    }
  }
  syncConfiguration(...args: Parameters<AttributeSyncConfiguration['syncConfiguration']>) {
    return this.attributeSync.syncConfiguration(...args);
  }
  saveSyncConfiguration(...args: Parameters<AttributeSyncConfiguration['saveSyncConfiguration']>) {
    return this.attributeSync.saveSyncConfiguration(...args);
  }
  previewSyncTarget(...args: Parameters<AttributeSyncConfiguration['previewSyncTarget']>) {
    return this.attributeSync.previewSyncTarget(...args);
  }
  attributeFlows(...args: Parameters<AttributeSyncConfiguration['attributeFlows']>) {
    return this.attributeSync.attributeFlows(...args);
  }
  async saveType(tenant: string, actor: string, body: TypeBody, key?: string) {
    if (!body.displayName.trim()) throw new BadRequestException('Identity type name is required');
    const statuses = body.statuses ?? ['active', 'inactive', 'archived'];
    if (
      !Array.isArray(statuses) ||
      !statuses.length ||
      statuses.length > 32 ||
      new Set(statuses).size !== statuses.length ||
      !statuses.includes('active') ||
      statuses.some((value) => typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(value))
    )
      throw new BadRequestException('Statuses must be unique lowercase keys and include active');
    try {
      return await this.run(tenant, actor, async (m) => {
        const type = key
          ? await this.type(m, tenant, key, true)
          : m.create(IdentityType, { tenantId: tenant, key: body.key });
        if (key && body.key !== key)
          throw new BadRequestException('Identity type keys cannot change');
        if (key && body.version !== type.version)
          throw new ConflictException('Identity type changed; reload before saving');
        const [{ invalid }] = await m.query(
          'SELECT EXISTS(SELECT 1 FROM identities WHERE tenant_id=$1 AND kind=$2 AND NOT(status=ANY($3::text[]))) AS invalid',
          [tenant, type.key, statuses],
        );
        if (invalid)
          throw new BadRequestException('Existing identities use a status removed from this type');
        type.displayName = body.displayName.trim();
        type.description = body.description ?? null;
        type.statuses = statuses;
        const nextCategory = body.category ?? type.category ?? 'person';
        if (key && nextCategory !== type.category) {
          const [{ incompatible }] = await m.query(
            `SELECT EXISTS(SELECT 1 FROM identities i WHERE i.tenant_id=$1 AND i.kind=$2 AND
            (($3='person' AND (i.owner_identity_id IS NOT NULL OR i.owner_workgroup_id IS NOT NULL)) OR
             ($3<>'person' AND (i.manager_id IS NOT NULL OR EXISTS(SELECT 1 FROM identities d WHERE d.tenant_id=i.tenant_id AND (d.manager_id=i.id OR d.owner_identity_id=i.id)))))) AS incompatible`,
            [tenant, type.key, nextCategory],
          );
          if (incompatible)
            throw new BadRequestException(
              'Reassign incompatible relationships before changing identity category',
            );
        }
        type.category = nextCategory;
        type.requireOwner = body.requireOwner ?? type.requireOwner ?? false;
        if (type.category === 'person' && type.requireOwner)
          throw new BadRequestException('Human identity types cannot require an owner');
        if (type.requireOwner) {
          const [{ missing }] = await m.query(
            'SELECT EXISTS(SELECT 1 FROM identities WHERE tenant_id=$1 AND kind=$2 AND owner_identity_id IS NULL AND owner_workgroup_id IS NULL) AS missing',
            [tenant, type.key],
          );
          if (missing)
            throw new BadRequestException(
              'Assign owners to existing identities before requiring ownership',
            );
        }
        return m.save(IdentityType, type);
      });
    } catch (error) {
      if (error instanceof QueryFailedError && error.driverError.code === '23505')
        throw new ConflictException('This identity type key already exists');
      throw error;
    }
  }
  async addDefinition(tenant: string, actor: string, key: string, body: DefinitionBody) {
    if (['constructor', 'prototype', '__proto__'].includes(body.key) || !body.displayName.trim())
      throw new BadRequestException('Invalid attribute key or label');
    try {
      return await this.run(tenant, actor, async (m) => {
        await this.type(m, tenant, key, true);
        const definition = m.create(IdentityAttributeDefinition, {
          tenantId: tenant,
          identityType: key,
          ...body,
          displayName: body.displayName.trim(),
          required: body.required ?? false,
          multiValued: body.multiValued ?? false,
          hidden: body.hidden ?? false,
          section: body.section?.trim() || null,
        });
        if (definition.required && (await m.existsBy(Identity, { tenantId: tenant, kind: key })))
          throw new BadRequestException(
            'Add this attribute as optional first; existing identities have no value for it',
          );
        return m.save(IdentityAttributeDefinition, definition);
      });
    } catch (error) {
      if (error instanceof QueryFailedError && error.driverError.code === '23505')
        throw new ConflictException('This attribute key already exists for this identity type');
      throw error;
    }
  }
  async definition(m: EntityManager, tenant: string, key: string, id: string) {
    const definition = await m.findOneBy(IdentityAttributeDefinition, {
      tenantId: tenant,
      identityType: key,
      id,
    });
    if (!definition) throw new NotFoundException('Identity attribute not found');
    return definition;
  }
  async updateDefinition(
    tenant: string,
    actor: string,
    key: string,
    id: string,
    body: UpdateDefinitionBody,
  ) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      const definition = await this.definition(m, tenant, key, id);
      if (body.version !== definition.version)
        throw new ConflictException('Attribute changed; reload before saving');
      if (body.key !== definition.key)
        throw new BadRequestException('Attribute keys cannot change');
      if (!body.displayName.trim()) throw new BadRequestException('Attribute name is required');
      Object.assign(definition, {
        displayName: body.displayName.trim(),
        dataType: body.dataType,
        required: body.required ?? false,
        multiValued: body.multiValued ?? false,
        hidden: body.hidden ?? definition.hidden,
        section: body.section === undefined ? definition.section : body.section?.trim() || null,
      });
      // Lock existing identities so schema validation and the update are atomic.
      const identities = await m.find(Identity, {
        where: { tenantId: tenant, kind: key },
        lock: { mode: 'pessimistic_write' },
      });
      for (const identity of identities) {
        const values = Object.hasOwn(identity.attributes, definition.key)
          ? { [definition.key]: identity.attributes[definition.key] }
          : {};
        try {
          validateIdentityAttributes(values, [definition]);
        } catch {
          throw new BadRequestException(
            'Existing identity values do not match these settings. Update the values before changing the attribute.',
          );
        }
      }
      return m.save(IdentityAttributeDefinition, definition);
    });
  }
  async removeDefinition(tenant: string, actor: string, key: string, id: string, version: number) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      const definition = await this.definition(m, tenant, key, id);
      if (definition.version !== version)
        throw new ConflictException('Attribute changed; reload before removing');
      const mappings = await m.findBy(IdentityAttributeMapping, {
        tenantId: tenant,
        identityType: key,
      });
      for (const mapping of mappings) {
        const rules = mapping.rules.filter((rule) => rule.target !== definition.key);
        if (rules.length !== mapping.rules.length) {
          mapping.rules = rules;
          await m.save(IdentityAttributeMapping, mapping);
        }
      }
      await m
        .createQueryBuilder()
        .update(Identity)
        .set({ attributes: () => 'attributes - :attribute' })
        .where('tenant_id = :tenant AND kind = :kind AND attributes ? :attribute', {
          tenant,
          kind: key,
          attribute: definition.key,
        })
        .execute();
      await m.delete(IdentityAttributeDefinition, { tenantId: tenant, identityType: key, id });
      return { removed: true };
    });
  }
  async attributeSources(m: EntityManager, tenant: string, key: string, id: string) {
    const definition = await this.definition(m, tenant, key, id);
    const mappings = await m.find(IdentityAttributeMapping, {
      where: { tenantId: tenant, identityType: key },
      order: { applicationId: 'ASC' },
    });
    const sources = mappings.flatMap((mapping) =>
      mapping.rules
        .filter((rule) => rule.target === definition.key)
        .map(({ target, ...rule }) => ({ applicationId: mapping.applicationId, ...rule })),
    );
    return { sources, revision: JSON.stringify([definition.version, sources]) };
  }
  async saveSources(tenant: string, actor: string, key: string, id: string, body: SourcesBody) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      const definition = await this.definition(m, tenant, key, id);
      const current = await this.attributeSources(m, tenant, key, id);
      if (body.revision !== current.revision)
        throw new ConflictException(
          'Attribute sources changed; reopen the attribute before saving',
        );
      if (body.sources.length > 100)
        throw new BadRequestException('At most 100 sources are supported');
      const grouped = new Map<string, AttributeMapping[]>();
      for (const source of body.sources) {
        if (
          !source ||
          typeof source.applicationId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            source.applicationId,
          )
        )
          throw new BadRequestException('Select a valid source application');
        const { applicationId, ...rule } = source;
        const rules = grouped.get(applicationId) ?? [];
        rules.push({ ...rule, target: definition.key });
        grouped.set(applicationId, rules);
      }
      for (const [applicationId, rules] of grouped) {
        await this.application(m, tenant, applicationId);
        validateMappings(rules);
      }
      const mappings = await m.findBy(IdentityAttributeMapping, {
        tenantId: tenant,
        identityType: key,
      });
      for (const applicationId of new Set([
        ...grouped.keys(),
        ...mappings
          .filter((mapping) => mapping.rules.some((rule) => rule.target === definition.key))
          .map((mapping) => mapping.applicationId),
      ])) {
        const mapping =
          mappings.find((item) => item.applicationId === applicationId) ??
          m.create(IdentityAttributeMapping, {
            tenantId: tenant,
            identityType: key,
            applicationId,
            rules: [],
          });
        mapping.rules = [
          ...mapping.rules.filter((rule) => rule.target !== definition.key),
          ...(grouped.get(applicationId) ?? []),
        ];
        validateMappings(mapping.rules);
        stampMappings(mapping.rules);
        await m.save(IdentityAttributeMapping, mapping);
      }
      return this.attributeSources(m, tenant, key, id);
    });
  }
  async saveMapping(tenant: string, actor: string, key: string, appId: string, body: RulesBody) {
    validateMappings(body.rules);
    stampMappings(body.rules);
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      await this.application(m, tenant, appId);
      const definitions = await m.findBy(IdentityAttributeDefinition, {
        tenantId: tenant,
        identityType: key,
      });
      const keys = new Set(definitions.map((d) => d.key));
      if (body.rules.some((rule) => !keys.has(rule.target)))
        throw new BadRequestException(
          'Define each target attribute on this identity type before mapping it',
        );
      const current = await m.findOneBy(IdentityAttributeMapping, {
        tenantId: tenant,
        identityType: key,
        applicationId: appId,
      });
      if (body.version !== (current?.version ?? 0))
        throw new ConflictException('Mapping changed; reload before saving');
      const mapping =
        current ??
        m.create(IdentityAttributeMapping, {
          tenantId: tenant,
          identityType: key,
          applicationId: appId,
        });
      mapping.rules = body.rules;
      return m.save(IdentityAttributeMapping, mapping);
    });
  }
  async testSource(
    tenant: string,
    actor: string,
    key: string,
    attributeId: string,
    body: TestSourceBody,
  ) {
    const snapshot = await this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key);
      const definition = await this.definition(m, tenant, key, attributeId);
      const { applicationId, ...source } = body.source;
      if (
        typeof applicationId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(applicationId)
      )
        throw new BadRequestException('Select a source application');
      await this.application(m, tenant, applicationId);
      const account = await m.findOneBy(Account, {
        tenantId: tenant,
        applicationId,
        id: body.accountId,
      });
      if (!account) throw new NotFoundException('Account not found');
      const rule = { ...source, target: definition.key };
      validateMappings([rule]);
      return { definition, account, rule };
    });
    const result = await this.transforms.evaluate(tenant, actor, snapshot.account.attributes, [
      snapshot.rule,
    ]);
    validateIdentityAttributes(result.mapped, [{ ...snapshot.definition, required: false }]);
    return result;
  }
  async evaluate(
    tenant: string,
    actor: string,
    key: string,
    appId: string,
    accountId: string,
    identityId?: string,
    attributeId?: string,
  ) {
    // Read a consistent snapshot, then release the transaction before untrusted execution.
    const snapshot = await this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      await this.application(m, tenant, appId);
      const mapping = await m.findOneBy(IdentityAttributeMapping, {
        tenantId: tenant,
        identityType: key,
        applicationId: appId,
      });
      if (!mapping?.rules.length)
        throw new BadRequestException(
          'Configure mappings for this application and identity type first',
        );
      const account = await m.findOne(Account, {
        where: { tenantId: tenant, applicationId: appId, id: accountId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!account) throw new NotFoundException('Account not found');
      const definitions = await m.findBy(IdentityAttributeDefinition, {
        tenantId: tenant,
        identityType: key,
      });
      const attribute = attributeId ? await this.definition(m, tenant, key, attributeId) : null;
      const rules = attribute
        ? mapping.rules.filter((rule) => rule.target === attribute.key)
        : mapping.rules;
      if (!rules.length)
        throw new BadRequestException('No sources configured for this attribute and application');
      const identity = identityId
        ? await m.findOneBy(Identity, { tenantId: tenant, id: identityId })
        : null;
      if (identityId && !identity) throw new NotFoundException('Identity not found');
      return { mapping, account, definitions, rules, identity };
    });
    const result = await this.transforms.evaluate(
      tenant,
      actor,
      snapshot.account.attributes,
      snapshot.rules,
    );
    validateIdentityAttributes(
      result.mapped,
      snapshot.definitions.map((d) => ({ ...d, required: false })),
    );
    if (!identityId) return { ...result, identityId: snapshot.account.identityId };
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      const mapping = await m.findOneBy(IdentityAttributeMapping, {
        tenantId: tenant,
        identityType: key,
        applicationId: appId,
      });
      const account = await m.findOne(Account, {
        where: { tenantId: tenant, applicationId: appId, id: accountId },
        lock: { mode: 'pessimistic_write' },
      });
      const definitions = await m.findBy(IdentityAttributeDefinition, {
        tenantId: tenant,
        identityType: key,
      });
      const versions = (items: IdentityAttributeDefinition[]) =>
        JSON.stringify(
          items
            .map((item) => [item.id, item.version])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        );
      if (
        !account ||
        account.version !== snapshot.account.version ||
        mapping?.version !== snapshot.mapping.version ||
        versions(definitions) !== versions(snapshot.definitions)
      )
        throw new ConflictException(
          'Mapping, source account or schema changed during execution. Preview and apply again.',
        );
      if (account.identityId && account.identityId !== identityId)
        throw new ConflictException('Account is already correlated with another identity');
      const identity = await m.findOne(Identity, {
        where: { tenantId: tenant, id: identityId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!identity) throw new NotFoundException('Identity not found');
      if (identity.version !== snapshot.identity?.version)
        throw new ConflictException('Identity changed during execution. Preview and apply again.');
      if (identity.kind !== key)
        throw new BadRequestException('Identity does not belong to the selected identity type');
      if (identity.status !== 'active')
        throw new BadRequestException('Mapping requires an active identity');
      const attributes = { ...identity.attributes, ...result.mapped };
      validateIdentityAttributes(attributes, definitions);
      identity.attributes = attributes;
      await m.save(Identity, identity);
      await this.enqueueProvisioning(m, tenant, identity, {
        type: 'attribute_sync',
        sourceId: snapshot.mapping.id,
        sourceVersion: snapshot.mapping.version,
        accountId: account.id,
        reason: 'Applied account attribute mapping',
      });
      account.identityId = identityId;
      await m.save(Account, account);
      return { ...result, identityId };
    });
  }

  async previewIdentityAttribute(
    tenant: string,
    actor: string,
    key: string,
    attributeId: string,
    identityId: string,
  ) {
    const snapshot = await this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key);
      const definition = await this.definition(m, tenant, key, attributeId);
      const identity = await m.findOneBy(Identity, { tenantId: tenant, id: identityId });
      if (!identity || identity.kind !== key || identity.status !== 'active')
        throw new NotFoundException('Active identity not found');
      const sources = await this.attributeSources(m, tenant, key, attributeId);
      const account = await m.findOne(Account, {
        where: { tenantId: tenant, identityId, applicationId: sources.sources[0]?.applicationId },
      });
      if (!account)
        throw new NotFoundException(
          'No account from the configured application is linked to this identity',
        );
      const mapping = await m.findOneBy(IdentityAttributeMapping, {
        tenantId: tenant,
        identityType: key,
        applicationId: account.applicationId,
      });
      if (!mapping)
        throw new BadRequestException(
          'Configure mappings for this application and identity type first',
        );
      return {
        definition,
        account,
        rules: mapping.rules.filter((rule) => rule.target === definition.key),
      };
    });
    if (!snapshot.rules.length)
      throw new BadRequestException('No sources configured for this attribute and application');
    const result = await this.transforms.evaluate(
      tenant,
      actor,
      snapshot.account.attributes,
      snapshot.rules,
    );
    validateIdentityAttributes(result.mapped, [{ ...snapshot.definition, required: false }]);
    return {
      value: result.mapped[snapshot.definition.key] ?? null,
      applicationId: snapshot.account.applicationId,
    };
  }

  async refreshPlan(m: EntityManager, tenant: string, key: string) {
    return (
      (await m.findOneBy(IdentityAttributeRefreshPlan, {
        tenantId: tenant,
        identityType: key,
      })) ?? { rules: [], version: 0 }
    );
  }
  async saveRefreshPlan(tenant: string, actor: string, key: string, body: RefreshPlanBody) {
    try {
      validateRefreshRules(body.rules);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
    const grouped = new Map<string, RefreshRule[]>();
    for (const raw of body.rules) {
      const source = raw.applicationId;
      const { applicationId: _appId, ...rule } = raw;
      if (source !== undefined) {
        if (typeof source !== 'string' || !/^[a-f0-9-]{36}$/i.test(source))
          throw new BadRequestException('Select a valid source application');
        const items = grouped.get(source) ?? [];
        items.push(raw);
        grouped.set(source, items);
      } else grouped.set('', [...(grouped.get('') ?? []), raw]);
    }
    for (const [applicationId, rules] of grouped) {
      if (rules.length)
        validateMappings(
          rules.map((rule) => ({
            target: rule.target,
            sourcePath: rule.sourcePath ?? ['__identity_attributes__'],
            inputs: rule.inputs,
            transforms: rule.transforms,
            missing: rule.missing,
          })),
        );
      if (applicationId)
        await this.run(tenant, actor, (m) => this.application(m, tenant, applicationId));
    }
    const targets = new Set<string>();
    for (const rule of body.rules) {
      if (targets.has(rule.target))
        throw new BadRequestException('Refresh targets must be unique and ordered');
      targets.add(rule.target);
      if (
        rule.sourcePath === undefined &&
        !rule.inputs?.length &&
        !rule.transforms.some((step) => step.op === 'default')
      )
        throw new BadRequestException(
          'A source-free rule needs an identity attribute input or a default transform',
        );
    }
    for (const rule of body.rules)
      stampMappings([
        {
          target: rule.target,
          sourcePath: rule.sourcePath ?? ['__identity_attributes__'],
          inputs: rule.inputs,
          transforms: rule.transforms,
          missing: rule.missing,
        },
      ]);
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      const definitions = await m.findBy(IdentityAttributeDefinition, {
        tenantId: tenant,
        identityType: key,
      });
      const keys = new Set(definitions.map((d) => d.key));
      if (
        body.rules.some(
          (rule) =>
            !keys.has(rule.target) ||
            (!rule.applicationId && rule.sourcePath && !keys.has(rule.sourcePath[0])) ||
            (rule.inputs ?? []).some((input) => !keys.has(input.sourcePath[0])),
        )
      )
        throw new BadRequestException('Refresh rules must use defined identity attributes');
      const current = await m.findOneBy(IdentityAttributeRefreshPlan, {
        tenantId: tenant,
        identityType: key,
      });
      if (body.version !== (current?.version ?? 0))
        throw new ConflictException('Refresh plan changed; reload before saving');
      const plan =
        current ??
        m.create(IdentityAttributeRefreshPlan, { tenantId: tenant, identityType: key, rules: [] });
      plan.rules = body.rules;
      return m.save(IdentityAttributeRefreshPlan, plan);
    });
  }
  async refreshIdentity(tenant: string, actor: string, id: string) {
    const read = async (m: EntityManager) => {
      const identity = await m.findOneBy(Identity, { tenantId: tenant, id });
      if (!identity) throw new NotFoundException('Identity not found');
      const accounts = await m.find(Account, {
        where: { tenantId: tenant, identityId: id },
        order: { id: 'ASC' },
      });
      const mappings = await m.find(IdentityAttributeMapping, {
        where: { tenantId: tenant, identityType: identity.kind },
        order: { id: 'ASC' },
      });
      const definitions = await m.find(IdentityAttributeDefinition, {
        where: { tenantId: tenant, identityType: identity.kind },
        order: { id: 'ASC' },
      });
      const plan = await this.refreshPlan(m, tenant, identity.kind);
      return { identity, accounts, mappings, definitions, plan };
    };
    const snapshot = await this.run(tenant, actor, read);
    const attributes = { ...snapshot.identity.attributes };
    for (const mapping of snapshot.mappings) {
      const account = snapshot.accounts.find(
        (item) => item.applicationId === mapping.applicationId,
      );
      if (account && mapping.rules.length)
        Object.assign(
          attributes,
          (await this.transforms.evaluate(tenant, actor, account.attributes, mapping.rules)).mapped,
        );
    }
    for (const rule of snapshot.plan.rules) {
      const account = rule.applicationId
        ? snapshot.accounts.find((item) => item.applicationId === rule.applicationId)
        : null;
      const source = account?.attributes ?? (rule.applicationId ? {} : attributes);
      Object.assign(
        attributes,
        (
          await this.transforms.evaluatePrepared(tenant, actor, [
            prepareRefreshRule(source, rule, attributes),
          ])
        ).mapped,
      );
    }
    validateIdentityAttributes(attributes, snapshot.definitions);
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, snapshot.identity.kind, true);
      const identity = await m.findOne(Identity, {
        where: { tenantId: tenant, id },
        lock: { mode: 'pessimistic_write' },
      });
      const current = await read(m);
      const revision = (state: typeof snapshot) =>
        JSON.stringify([
          state.identity.version,
          state.accounts.map((a) => [a.id, a.version]),
          state.mappings.map((a) => [a.id, a.version]),
          state.definitions.map((a) => [a.id, a.version]),
          state.plan.version,
        ]);
      if (!identity || revision(current) !== revision(snapshot))
        throw new ConflictException(
          'Identity, sources or configuration changed during refresh; try again',
        );
      identity.attributes = attributes;
      await m.save(Identity, identity);
      await this.enqueueProvisioning(m, tenant, identity, {
        type: 'attribute_sync',
        sourceId: identity.id,
        sourceVersion: identity.version,
        reason: 'Identity attribute refresh',
      });
      return identity;
    });
  }
  async createRefreshTask(tenant: string, actor: string, key: string) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key, true);
      if (
        await m.existsBy(IdentityRefreshTask, {
          tenantId: tenant,
          identityType: key,
          status: In(['queued', 'running']),
        })
      )
        throw new ConflictException('An identity refresh task is already active for this type');
      const [counts] = await m.query(
        "SELECT count(*)::int AS count FROM identities WHERE tenant_id=$1 AND kind=$2 AND status='active'",
        [tenant, key],
      );
      const plan = await this.refreshPlan(m, tenant, key);
      const task = m.create(IdentityRefreshTask, {
        tenantId: tenant,
        identityType: key,
        requestedBy: actor,
        status: 'queued',
        totalCount: counts.count,
        processedCount: 0,
        planVersion: plan.version,
        planRules: plan.rules,
      });
      return m.save(IdentityRefreshTask, task);
    });
  }
  // Runs are durable: the worker drains queued batches independently of HTTP requests.
  async runRefreshTask(tenant: string, actor: string, key: string, id: string) {
    return this.run(tenant, actor, async (m) => {
      const task = await m.findOneBy(IdentityRefreshTask, {
        tenantId: tenant,
        identityType: key,
        id,
      });
      if (!task) throw new NotFoundException('Refresh task not found');
      return task;
    });
  }

  async processRefreshBatch(
    tenant: string,
    actor: string,
    key: string,
    id: string,
    leaseToken: string,
  ) {
    try {
      const snapshot = await this.run(tenant, actor, async (m) => {
        const task = await m.findOneBy(IdentityRefreshTask, {
          tenantId: tenant,
          identityType: key,
          id,
          status: 'running',
          leaseToken,
        });
        if (!task) return null;
        // Keyset pagination plus one lookahead avoids rescanning the remaining population.
        const page = await m
          .createQueryBuilder(Identity, 'identity')
          .where(
            'identity.tenantId = :tenant AND identity.kind = :key AND identity.status = :status',
            { tenant, key, status: 'active' },
          )
          .andWhere(
            task.lastIdentityId ? 'identity.id > :lastId' : '1=1',
            task.lastIdentityId ? { lastId: task.lastIdentityId } : {},
          )
          .orderBy('identity.id', 'ASC')
          .take(51)
          .getMany();
        const identities = page.slice(0, 50);
        const definitions = await m.findBy(IdentityAttributeDefinition, {
          tenantId: tenant,
          identityType: key,
        });
        const mappings = await m.find(IdentityAttributeMapping, {
          where: { tenantId: tenant, identityType: key },
          order: { id: 'ASC' },
        });
        const applicationIds = [
          ...new Set([
            ...mappings
              .filter((mapping) => mapping.rules.length)
              .map((mapping) => mapping.applicationId),
            ...task.planRules.flatMap((rule) => (rule.applicationId ? [rule.applicationId] : [])),
          ]),
        ];
        // At most one account per identity/source, even when an identity owns many accounts.
        const accounts =
          identities.length && applicationIds.length
            ? await m
                .createQueryBuilder(Account, 'account')
                .select([
                  'account.id',
                  'account.identityId',
                  'account.applicationId',
                  'account.attributes',
                ])
                .distinctOn(['account.identityId', 'account.applicationId'])
                .where(
                  'account.tenantId = :tenant AND account.identityId IN (:...ids) AND account.applicationId IN (:...applicationIds)',
                  { tenant, ids: identities.map((identity) => identity.id), applicationIds },
                )
                .orderBy('account.identityId', 'ASC')
                .addOrderBy('account.applicationId', 'ASC')
                .addOrderBy('account.id', 'ASC')
                .getMany()
            : [];
        return { task, identities, definitions, mappings, accounts, hasMore: page.length > 50 };
      });
      if (!snapshot) return;
      const accounts = new Map(
        snapshot.accounts.map((account) => [
          `${account.identityId}:${account.applicationId}`,
          account,
        ]),
      );
      const definitions = snapshot.definitions.map((definition) => ({
        ...definition,
        required: false,
      }));
      const preparedResults = snapshot.identities.map((identity) => ({
        identity,
        input: { ...identity.attributes },
        mapped: {} as Record<string, unknown>,
      }));
      type PreparedIdentity = (typeof preparedResults)[number];
      const apply = (item: PreparedIdentity, mapped: Record<string, unknown>) => {
        Object.assign(item.mapped, mapped);
        Object.assign(item.input, mapped);
      };
      const native = async (
        items: PreparedIdentity[],
        evaluate: (item: PreparedIdentity) => Promise<{ mapped: Record<string, unknown> }>,
      ) => {
        for (let start = 0; start < items.length; start += 2) {
          const group = items.slice(start, start + 2);
          const results = await Promise.allSettled(group.map(evaluate));
          const failed = results.find(
            (result): result is PromiseRejectedResult => result.status === 'rejected',
          );
          if (failed) throw failed.reason;
          results.forEach((result, index) => {
            if (result.status === 'fulfilled') apply(group[index], result.value.mapped);
          });
        }
      };
      // Batch each mapping across the resident identities, preserving mapping precedence.
      for (const mapping of snapshot.mappings) {
        if (!mapping.rules.length) continue;
        const items = preparedResults.filter((item) =>
          accounts.has(`${item.identity.id}:${mapping.applicationId}`),
        );
        const attributes = (item: PreparedIdentity) =>
          accounts.get(`${item.identity.id}:${mapping.applicationId}`)!.attributes;
        if (
          mapping.rules.some((rule) => rule.transforms.some((step) => step.op === 'javascript'))
        ) {
          const result = await this.transforms.evaluateBatch(
            tenant,
            actor,
            items.map((item) => ({ id: item.identity.id, attributes: attributes(item) })),
            mapping.rules,
          );
          for (const item of items) apply(item, result[item.identity.id]);
        } else
          await native(items, (item) =>
            this.transforms.evaluate(tenant, actor, attributes(item), mapping.rules),
          );
      }
      // Later plan rules see the values produced by earlier mappings and plan rules.
      for (const rule of snapshot.task.planRules) {
        const prepare = (item: PreparedIdentity) => {
          const account = rule.applicationId
            ? accounts.get(`${item.identity.id}:${rule.applicationId}`)
            : null;
          return prepareRefreshRule(
            account?.attributes ?? (rule.applicationId ? {} : item.input),
            rule,
            item.input,
          );
        };
        if (rule.transforms.some((step) => step.op === 'javascript')) {
          const result = await this.transforms.evaluatePreparedBatch(
            tenant,
            actor,
            preparedResults.map((item) => ({ id: item.identity.id, rules: [prepare(item)] })),
          );
          for (const item of preparedResults) apply(item, result[item.identity.id]);
        } else
          await native(preparedResults, (item) =>
            this.transforms.evaluatePrepared(tenant, actor, [prepare(item)]),
          );
      }
      for (const item of preparedResults) validateIdentityAttributes(item.mapped, definitions);
      await this.run(tenant, actor, async (m) => {
        // Fence expired workers: only the current lease may commit or advance the cursor.
        const current = await m.findOne(IdentityRefreshTask, {
          where: { tenantId: tenant, identityType: key, id, status: 'running', leaseToken },
          lock: { mode: 'pessimistic_write' },
        });
        if (!current) return;
        if (preparedResults.length) {
          const updates = preparedResults.map(({ identity, mapped }) => ({
            id: identity.id,
            version: identity.version,
            attributes: { ...identity.attributes, ...mapped },
          }));
          const changed: { id: string }[] = await m.query(
            `
            WITH changed AS (
              UPDATE identities identity SET attributes = input.attributes
              FROM jsonb_to_recordset($2::jsonb) AS input(id uuid, version integer, attributes jsonb)
              WHERE identity.tenant_id = $1 AND identity.id = input.id AND identity.version = input.version
              RETURNING identity.id
            ) SELECT id FROM changed`,
            [tenant, JSON.stringify(updates)],
          );
          if (changed.length !== updates.length)
            throw new ConflictException('Identity changed during refresh; start a new task');
          const apps = await m.find(Application, {
            where: { tenantId: tenant, status: 'active' },
            select: ['id', 'status', 'connectorType', 'connectorConfig', 'provisioningPolicy'],
          });
          await this.provisioning.queueBatchIn(m, tenant, apps, snapshot.identities, {
            type: 'attribute_sync',
            sourceId: current.id,
            refreshTaskId: current.id,
            reason: 'Background identity attribute refresh',
          });
          current.processedCount += preparedResults.length;
          current.lastIdentityId = preparedResults[preparedResults.length - 1].identity.id;
        }
        current.status = snapshot.hasMore ? 'queued' : 'succeeded';
        if (!snapshot.hasMore) current.finishedAt = new Date();
        current.leaseToken = null;
        current.leaseExpiresAt = null;
        await m.save(IdentityRefreshTask, current);
      });
    } catch (error) {
      await this.run(tenant, actor, (m) =>
        m.update(
          IdentityRefreshTask,
          { tenantId: tenant, id, status: 'running', leaseToken },
          {
            status: 'failed',
            error: refreshFailureMessage(error),
            finishedAt: new Date(),
            leaseToken: null,
            leaseExpiresAt: null,
          },
        ),
      );
      throw error;
    }
  }
}
