import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { accountAcceptsIdentity } from '../../contracts/application-object-types';
import {
  attributeSyncPolicies,
  defaultAccountType,
  updatePolicy,
} from '../../contracts/provisioning-policies';
import { checkVersion } from '../../platform/database/record-validation';
import { TenantContext } from '../../platform/database/tenant-context';
import { TransformService } from '../../platform/transforms/service';
import { Account } from '../applications/account.entities';
import { Application } from '../applications/application.entity';
import { createConnector } from '../applications/connectors/connectors.registry';
import { Identity } from '../identities/identity.entity';
import { desiredAuthorizations } from './access-fulfillment';
import { validatePolicyReferences } from './policy-references';
import { ProvisioningPolicyBody, ProvisioningPreviewBody } from './provisioning.dto';
import { validatePolicy, validatePolicyConfiguration } from './provisioning.policy';
import { queueApplicationReconciliation } from './queue-application-reconciliation';

/** Policy editing and previews are separate from durable execution and retry handling. */
export class ProvisioningConfiguration {
  constructor(
    private readonly context: TenantContext,
    private readonly transforms: TransformService,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async preview(tenant: string, actor: string, appId: string, body: ProvisioningPreviewBody) {
    validatePolicy(body.policy);
    const context = await this.run(tenant, actor, async (m) => {
      const app = await m.findOneByOrFail(Application, { tenantId: tenant, id: appId });
      const identity = await m.findOneByOrFail(Identity, { tenantId: tenant, id: body.identityId });
      const accountType = body.policy.accountType;
      if (!accountAcceptsIdentity(app.connectorConfig, accountType, identity.kind))
        throw new BadRequestException('Select an identity compatible with this policy');
      const [accounts, accountCount] = await m.findAndCount(Account, {
        where: { tenantId: tenant, applicationId: appId, identityId: identity.id, accountType },
        order: { id: 'ASC' },
        take: 2,
      });
      const intended = await desiredAuthorizations(m, tenant, identity.id, appId, accountType);
      return { app, identity, accountType, accounts, accountCount, intended };
    });
    const { app, identity, accountType, accounts, accountCount, intended } = context;
    const core = {
      id: identity.id,
      displayName: identity.displayName,
      email: identity.email,
      kind: identity.kind,
      status: identity.status,
    };
    const previewPolicy =
      body.action === 'update'
        ? (updatePolicy(
            {
              ...app.provisioningPolicy,
              accountPolicies: [body.policy],
              attributeSyncPolicies: attributeSyncPolicies(app.provisioningPolicy),
            },
            identity.kind,
            accountType,
          ) ?? body.policy)
        : body.policy;
    const rules = previewPolicy.mappings?.[body.action] ?? [];
    const mapped = rules.length
      ? (
          await this.transforms.evaluate(
            tenant,
            actor,
            { identity: { ...core, attributes: identity.attributes } },
            rules,
            { ...core, ...identity.attributes },
          )
        ).mapped
      : {};
    const missingAttributes = (previewPolicy.requiredAttributes?.[body.action] ?? []).filter(
      (key) => mapped[key] == null || mapped[key] === '',
    );
    const connector = app.connectorType
      ? createConnector(app.connectorType, app.connectorConfig, { tenant, actor, secret: '' })
      : null;
    return {
      identity: { id: identity.id, displayName: identity.displayName, kind: identity.kind },
      accountType,
      account: accountCount === 1 ? { id: accounts[0].id, username: accounts[0].username } : null,
      selection: accountCount > 1 ? 'needs_account' : accountCount === 1 ? 'existing' : 'missing',
      intendedEntitlements: intended.length,
      canCreate:
        !accountCount &&
        !!intended.length &&
        identity.status === 'active' &&
        body.policy.enabled === true &&
        !!connector?.supports('create', accountType),
      action: body.action,
      supported: connector?.supports(body.action, accountType) ?? false,
      enabled: body.policy.enabled === true,
      missingAttributes,
      attributes: Object.fromEntries(
        Object.entries(mapped).map(([key, value]) => [
          key,
          /(password|secret|token|credential)/i.test(key) ? '[redacted]' : value,
        ]),
      ),
    };
  }
  async savePolicy(tenant: string, actor: string, appId: string, body: ProvisioningPolicyBody) {
    return this.run(tenant, actor, async (m) => {
      const app = await m.findOne(Application, {
        where: { tenantId: tenant, id: appId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!app) throw new BadRequestException('Application not found');
      if (app.connectorType === 'platform')
        throw new BadRequestException('Platform provisioning is managed automatically');
      validatePolicyConfiguration(body.policy);
      checkVersion(app, body.version, 'Application');
      await validatePolicyReferences(m, tenant, actor, app, body.policy);
      const previousDefault = defaultAccountType(app.provisioningPolicy);
      app.provisioningPolicy = body.policy;
      const saved = await m.save(Application, app);
      if (previousDefault !== defaultAccountType(saved.provisioningPolicy))
        await queueApplicationReconciliation(m, tenant, app.id, {
          type: 'manual',
          sourceId: app.id,
          sourceVersion: saved.version,
          reason: 'Application default account type changed',
        });
      return { policy: saved.provisioningPolicy, version: saved.version };
    });
  }
}
