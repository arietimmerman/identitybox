import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type {
  PolicyConfiguration,
  ProvisioningAction,
} from '../../contracts/provisioning-policies';
import { objectTypes } from '../../contracts/application-object-types';
import { createConnector } from '../applications/connectors/connectors.registry';
import type { Application } from '../applications/application.entity';

/** Validate references in one query, not one query per policy/rule. */
export async function validatePolicyReferences(
  m: EntityManager,
  tenant: string,
  actor: string,
  app: Application,
  config: PolicyConfiguration,
) {
  const accountTypes = new Map(
    objectTypes(app.connectorConfig).accounts.map((type) => [
      type.key,
      new Set(type.identityTypes ?? []),
    ]),
  );
  if (!accountTypes.has(config.defaultAccountType))
    throw new BadRequestException('Choose a configured default account type');
  const rows: { key: string; statuses: string[] }[] = await m.query(
    'SELECT key,statuses FROM identity_types WHERE tenant_id=$1',
    [tenant],
  );
  const types = new Map(rows.map((t) => [t.key, new Set(t.statuses)]));
  const connector = app.connectorType
    ? createConnector(app.connectorType, app.connectorConfig, { tenant, actor, secret: '' })
    : null;
  function scope(account: string, identity?: string | null) {
    if (!accountTypes.has(account))
      throw new BadRequestException('Choose a configured account type');
    if (identity && !types.has(identity)) throw new BadRequestException('Identity type not found');
    const accepted = accountTypes.get(account)!;
    if (identity && accepted.size && !accepted.has(identity))
      throw new BadRequestException('This account type cannot represent the policy identity type');
  }
  function capability(account: string, actions: Iterable<ProvisioningAction>) {
    if (connector?.provisioningMode !== 'remote')
      throw new BadRequestException(
        'Configure a write-back connection before enabling provisioning',
      );
    for (const action of actions)
      if (!connector.supports(action, account))
        throw new BadRequestException(
          `Configure and enable the ${action} connector operation for ${account}`,
        );
  }
  for (const p of config.accountPolicies) {
    scope(p.accountType);
    if (p.enabled) {
      const actions = new Set(
        Object.entries(p.mappings ?? {})
          .filter(([, rules]) => rules?.length)
          .map(([action]) => action as ProvisioningAction),
      );
      if (actions.has('create')) actions.add('update');
      capability(p.accountType, actions);
    }
  }
  for (const p of config.lifecyclePolicies) {
    scope(p.accountType, p.identityType);
    const statuses = types.get(p.identityType)!;
    for (const r of p.rules)
      if (!statuses.has(r.toStatus) || (r.fromStatus && !statuses.has(r.fromStatus)))
        throw new BadRequestException('Lifecycle rules must use configured identity statuses');
    if (p.enabled && p.rules.length)
      capability(p.accountType, new Set(p.rules.map((r) => r.action)));
  }
  for (const p of config.attributeSyncPolicies) {
    scope(p.accountType, p.identityType);
    if (p.mappings.some((r) => r.enabled)) capability(p.accountType, ['update']);
  }
}
