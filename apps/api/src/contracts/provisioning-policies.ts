import type { AttributeMapping } from '../modules/applications/connectors/config';
export type ProvisioningAction = 'create' | 'update' | 'enable' | 'disable' | 'delete';
export type AccountPolicy = {
  accountType: string;
  enabled: boolean;
  mappings?: Partial<Record<ProvisioningAction, AttributeMapping[]>>;
  requiredAttributes?: Partial<Record<ProvisioningAction, string[]>>;
};
export type LifecycleRule = {
  fromStatus?: string;
  toStatus: string;
  action: 'enable' | 'disable' | 'delete';
};
export type LifecyclePolicy = {
  identityType: string;
  accountType: string;
  enabled: boolean;
  rules: LifecycleRule[];
};
export type AttributeSyncPolicy = {
  identityType: string | null;
  accountType: string;
  mappings: (AttributeMapping & { enabled: boolean })[];
  requiredAttributes: string[];
};
export type PolicyConfiguration = {
  defaultAccountType: string;
  accountPolicies: AccountPolicy[];
  lifecyclePolicies: LifecyclePolicy[];
  attributeSyncPolicies: AttributeSyncPolicy[];
};
export function emptyPolicyConfiguration(defaultAccountType = 'user'): PolicyConfiguration {
  return {
    defaultAccountType,
    accountPolicies: [],
    lifecyclePolicies: [],
    attributeSyncPolicies: [],
  };
}
export const defaultAccountType = (config: PolicyConfiguration) => config.defaultAccountType;
export const provisioningPolicies = (config: PolicyConfiguration) => config.accountPolicies;
export const lifecyclePolicies = (config: PolicyConfiguration) => config.lifecyclePolicies;
export const attributeSyncPolicies = (config: PolicyConfiguration) => config.attributeSyncPolicies;
export const hasEnabledSyncTargets = (policy: AttributeSyncPolicy) =>
  policy.mappings.some((r) => r.enabled);
const key = (identity: string | null, account: string) => JSON.stringify([identity, account]);
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
/** Request/batch-owned snapshot. Maps never escape and input drafts are never frozen. */
export function compilePolicies(input: PolicyConfiguration) {
  const config = freeze(structuredClone(input));
  const accounts = new Map(config.accountPolicies.map((p) => [p.accountType, p]));
  const sync = new Map(
    config.attributeSyncPolicies.map((p) => [key(p.identityType, p.accountType), p]),
  );
  const lifecycle = new Map(
    config.lifecyclePolicies.map((p) => [key(p.identityType, p.accountType), p]),
  );
  const transitions = new Map<string, LifecyclePolicy>();
  for (const p of config.lifecyclePolicies)
    for (const r of p.rules)
      transitions.set(
        JSON.stringify([p.identityType, p.accountType, r.fromStatus ?? null, r.toStatus, r.action]),
        p,
      );
  const updates = new Map<string, AccountPolicy | undefined>();
  const account = (accountType = config.defaultAccountType) => accounts.get(accountType);
  return Object.freeze({
    config,
    account,
    lifecycle(
      identityType: string,
      accountType: string,
      transition?: { fromStatus?: string; toStatus?: string; action?: string },
    ) {
      if (!transition) return lifecycle.get(key(identityType, accountType));
      const lookup = (from: string | null) =>
        transitions.get(
          JSON.stringify([identityType, accountType, from, transition.toStatus, transition.action]),
        );
      return lookup(transition.fromStatus ?? null) ?? lookup(null);
    },
    sync(identityType: string, accountType: string) {
      return sync.get(key(identityType, accountType)) ?? sync.get(key(null, accountType));
    },
    update(identityType: string, accountType: string): AccountPolicy | undefined {
      const scopeKey = key(identityType, accountType);
      if (updates.has(scopeKey)) return updates.get(scopeKey);
      const policy = account(accountType);
      const scope = sync.get(key(identityType, accountType)) ?? sync.get(key(null, accountType));
      if (!scope || !hasEnabledSyncTargets(scope)) {
        updates.set(scopeKey, policy);
        return policy;
      }
      const active = scope.mappings.filter((r) => r.enabled);
      const targets = new Set(active.map((r) => r.target));
      const accountRules = policy?.enabled ? (policy.mappings?.update ?? []) : [];
      const overridden = new Set(accountRules.map((rule) => rule.target));
      const rules = [
        ...active
          .filter((rule) => !overridden.has(rule.target))
          .map(({ enabled: _enabled, ...rule }) => rule),
        ...accountRules,
      ];
      const result: AccountPolicy = freeze({
        ...policy,
        accountType,
        enabled: true,
        mappings: { ...policy?.mappings, update: rules },
        requiredAttributes: {
          ...policy?.requiredAttributes,
          update: [
            ...new Set([
              ...scope.requiredAttributes.filter((t) => targets.has(t)),
              ...(policy?.enabled ? (policy.requiredAttributes?.update ?? []) : []),
            ]),
          ],
        },
      });
      updates.set(scopeKey, result);
      return result;
    },
  });
}
export function resolveProvisioningPolicy(
  config: PolicyConfiguration,
  _identityType: string,
  accountType = config.defaultAccountType,
) {
  return compilePolicies(config).account(accountType);
}
export function resolveLifecyclePolicy(
  config: PolicyConfiguration,
  identityType: string,
  accountType: string,
  transition?: { fromStatus?: string; toStatus?: string; action?: string },
) {
  return compilePolicies(config).lifecycle(identityType, accountType, transition);
}
export function updatePolicy(
  config: PolicyConfiguration,
  identityType: string,
  accountType: string,
) {
  return compilePolicies(config).update(identityType, accountType);
}
