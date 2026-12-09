import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { accountAcceptsIdentity, objectTypes } from '../../contracts/application-object-types';
import {
  attributeSyncPolicies,
  provisioningPolicies,
  type ProvisioningAction,
} from '../../contracts/provisioning-policies';
import { TenantContext } from '../../platform/database/tenant-context';
import { TransformService } from '../../platform/transforms/service';
import { Application } from '../applications/application.entity';
import { validateAttributeSyncPolicy } from '../provisioning/provisioning.policy';
import { Provisioning } from '../provisioning/provisioning.service';
import { AttributeSyncBody, AttributeSyncPreviewBody } from './identity-configuration.dto';
import { IdentityAttributeMapping, IdentityType } from './identity-configuration.entities';
import { findIdentityType } from './identity-configuration.queries';
import { Identity } from './identity.entity';

/** Attribute sync editing and previews share policy validation with provisioning. */
export class AttributeSyncConfiguration {
  constructor(
    private readonly context: TenantContext,
    private readonly transforms: TransformService,
    private readonly provisioning: Provisioning,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  type = findIdentityType;
  async syncConfiguration(tenant: string, actor: string, key: string, appId: string) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key);
      const app = await m.findOneByOrFail(Application, { tenantId: tenant, id: appId });
      return {
        version: app.version,
        accountSchema: app.accountSchema,
        accountTypes: objectTypes(app.connectorConfig).accounts.filter((type) =>
          accountAcceptsIdentity(app.connectorConfig, type.key, key),
        ),
        policies: attributeSyncPolicies(app.provisioningPolicy).filter(
          (p) => !p.identityType || p.identityType === key,
        ),
      };
    });
  }
  async saveSyncConfiguration(
    tenant: string,
    actor: string,
    key: string,
    appId: string,
    body: AttributeSyncBody,
  ) {
    const replacement = {
      identityType: key,
      accountType: body.accountType,
      mappings: body.rules,
      requiredAttributes: body.requiredAttributes,
    };
    validateAttributeSyncPolicy(replacement);
    const config = await this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key);
      const app = await m.findOneByOrFail(Application, { tenantId: tenant, id: appId });
      if (!accountAcceptsIdentity(app.connectorConfig, body.accountType, key))
        throw new BadRequestException('Account type cannot represent this identity type');
      const types = await m.find(IdentityType, { where: { tenantId: tenant } });
      // Expand wildcard scopes so editing one type preserves all other types.
      const sync = attributeSyncPolicies(app.provisioningPolicy).flatMap((policy) =>
        policy.identityType
          ? [policy]
          : types
              .filter((type) =>
                accountAcceptsIdentity(app.connectorConfig, policy.accountType, type.key),
              )
              .map((type) => ({ ...policy, identityType: type.key })),
      );
      return {
        ...app.provisioningPolicy,
        attributeSyncPolicies: [
          ...sync.filter((p) => p.identityType !== key || p.accountType !== body.accountType),
          replacement,
        ],
      };
    });
    await this.provisioning.savePolicy(tenant, actor, appId, {
      policy: config,
      version: body.version,
    });
    return this.syncConfiguration(tenant, actor, key, appId);
  }
  async previewSyncTarget(
    tenant: string,
    actor: string,
    key: string,
    appId: string,
    body: AttributeSyncPreviewBody,
  ) {
    validateAttributeSyncPolicy({
      identityType: key,
      accountType: body.accountType,
      mappings: body.rules,
      requiredAttributes: [],
    });
    const identity = await this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key);
      const app = await m.findOneByOrFail(Application, { tenantId: tenant, id: appId });
      if (!accountAcceptsIdentity(app.connectorConfig, body.accountType, key))
        throw new BadRequestException('Account type cannot represent this identity type');
      return m.findOneByOrFail(Identity, { tenantId: tenant, id: body.identityId, kind: key });
    });
    const core = {
      id: identity.id,
      displayName: identity.displayName,
      email: identity.email,
      kind: identity.kind,
      status: identity.status,
    };
    // Preview deliberately evaluates disabled targets, never queues or writes provisioning.
    const result = await this.transforms.evaluate(
      tenant,
      actor,
      { identity: { ...core, attributes: identity.attributes } },
      body.rules.map(({ enabled: _enabled, ...rule }) => rule),
      { ...core, ...identity.attributes },
    );
    return {
      attributes: Object.fromEntries(
        Object.entries(result.mapped).map(([field, value]) => [
          field,
          /(password|secret|token|credential)/i.test(field) ? '[redacted]' : value,
        ]),
      ),
    };
  }
  async attributeFlows(tenant: string, actor: string, key: string) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, tenant, key);
      const sources = await m.find(IdentityAttributeMapping, {
        where: { tenantId: tenant, identityType: key },
      });
      const apps = await m.find(Application, {
        where: { tenantId: tenant },
        select: ['id', 'name', 'status', 'connectorConfig', 'provisioningPolicy'],
      });
      return {
        sources: sources.flatMap((source) =>
          source.rules.map((rule) => ({
            attribute: rule.target,
            applicationId: source.applicationId,
            applicationName:
              apps.find((app) => app.id === source.applicationId)?.name ?? source.applicationId,
            path: rule.sourcePath?.join('/') ?? 'Transform',
          })),
        ),
        targets: apps.flatMap((app) =>
          [
            ...attributeSyncPolicies(app.provisioningPolicy).map((policy) => ({
              policy: { ...policy, enabled: true, mappings: { update: policy.mappings } },
              operation: 'Attribute sync',
            })),
            ...provisioningPolicies(app.provisioningPolicy).flatMap((policy) =>
              Object.keys(policy.mappings ?? {}).map((action) => ({
                policy: {
                  ...policy,
                  identityType: null,
                  mappings: {
                    update: policy.mappings?.[action as ProvisioningAction],
                  },
                },
                operation: `${action[0].toUpperCase()}${action.slice(1)} policy`,
              })),
            ),
          ]
            .filter(
              ({ policy }) =>
                (!policy.identityType || policy.identityType === key) &&
                accountAcceptsIdentity(app.connectorConfig, policy.accountType, key),
            )
            .flatMap(({ policy, operation }) =>
              (policy.mappings?.update ?? []).map((rule) => {
                const paths = [
                  rule.sourcePath,
                  ...(rule.inputs ?? []).map((input) => input.sourcePath),
                ];
                const attributes = [
                  ...new Set(
                    paths
                      .filter(
                        (path) => path?.[0] === 'identity' && path[1] === 'attributes' && path[2],
                      )
                      .map((path) => path![2]),
                  ),
                ];
                return {
                  applicationId: app.id,
                  applicationName: app.name,
                  accountType: policy.accountType,
                  enabled:
                    operation === 'Attribute sync'
                      ? rule.enabled !== false
                      : policy.enabled === true && app.status === 'active',
                  applicationActive: app.status === 'active',
                  attributes,
                  operation,
                  path: rule.target,
                  transformed: !!rule.transforms.length,
                };
              }),
            ),
        ),
      };
    });
  }
}
