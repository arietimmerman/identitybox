import { BadRequestException } from '@nestjs/common';
import { validateRules } from '../../platform/transforms/core';
import type {
  AccountPolicy,
  LifecyclePolicy,
  AttributeSyncPolicy,
  PolicyConfiguration,
} from '../../contracts/provisioning-policies';
export type {
  AccountPolicy,
  LifecyclePolicy,
  LifecycleRule,
  AttributeSyncPolicy,
  PolicyConfiguration,
} from '../../contracts/provisioning-policies';
export const ACTIONS = ['create', 'update', 'enable', 'disable', 'delete'] as const;
export type Action = (typeof ACTIONS)[number];
function fail(message: string): never {
  throw new BadRequestException(message);
}
function object(value: unknown, keys: readonly string[]): asserts value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Policy must be an object');
  if (Object.keys(value).some((k) => !keys.includes(k)))
    fail('Unsupported policy field; use the canonical configuration');
}
function identifier(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(value)) fail(`Invalid ${label}`);
}
function enabled(value: unknown) {
  if (typeof value !== 'boolean') fail('Enabled must be a boolean');
}
function required(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    value.some((k) => typeof k !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,119}$/.test(k))
  )
    fail('Required attributes must be safe attribute names');
}
function mappings(value: unknown, sync = false) {
  try {
    if (sync) {
      if (!Array.isArray(value)) fail('Sync mappings must be an array');
      for (const rule of value) {
        if (!rule || typeof rule !== 'object') fail('Invalid sync target');
        enabled(rule.enabled);
      }
      validateRules(
        value.map(({ enabled: _enabled, ...rule }) => rule),
        true,
      );
    } else validateRules(value, true);
  } catch (e) {
    fail((e as Error).message);
  }
}
export function validatePolicy(value: unknown): asserts value is AccountPolicy {
  object(value, ['accountType', 'enabled', 'mappings', 'requiredAttributes']);
  identifier(value.accountType, 'account type');
  enabled(value.enabled);
  if (value.mappings !== undefined) {
    object(value.mappings, ACTIONS);
    for (const rules of Object.values(value.mappings)) mappings(rules);
  }
  if (value.requiredAttributes !== undefined) {
    object(value.requiredAttributes, ACTIONS);
    for (const fields of Object.values(value.requiredAttributes)) required(fields);
  }
}
export function validateLifecyclePolicy(value: unknown): asserts value is LifecyclePolicy {
  object(value, ['identityType', 'accountType', 'enabled', 'rules']);
  identifier(value.identityType, 'identity type');
  identifier(value.accountType, 'account type');
  enabled(value.enabled);
  if (!Array.isArray(value.rules) || value.rules.length > 500)
    fail('Lifecycle rules must be a list of at most 500 rules');
  const destinations = new Map<string, Set<string>>();
  for (const rule of value.rules) {
    object(rule, ['fromStatus', 'toStatus', 'action']);
    identifier(rule.toStatus, 'destination status');
    if (rule.fromStatus !== undefined) identifier(rule.fromStatus, 'source status');
    if (rule.fromStatus === rule.toStatus || !['enable', 'disable', 'delete'].includes(rule.action))
      fail('Invalid lifecycle rule');
    const origins = destinations.get(rule.toStatus) ?? new Set<string>();
    const origin = rule.fromStatus ?? '*';
    if (origins.has(origin) || origins.has('*') || (origin === '*' && origins.size))
      fail('Lifecycle rules must not overlap');
    origins.add(origin);
    destinations.set(rule.toStatus, origins);
  }
}
export function validateAttributeSyncPolicy(value: unknown): asserts value is AttributeSyncPolicy {
  object(value, ['identityType', 'accountType', 'mappings', 'requiredAttributes']);
  if (value.identityType !== null) identifier(value.identityType, 'identity type');
  identifier(value.accountType, 'account type');
  mappings(value.mappings, true);
  required(value.requiredAttributes);
}
export function validatePolicyConfiguration(value: unknown): asserts value is PolicyConfiguration {
  object(value, [
    'defaultAccountType',
    'accountPolicies',
    'lifecyclePolicies',
    'attributeSyncPolicies',
  ]);
  identifier(value.defaultAccountType, 'default account type');
  for (const field of ['accountPolicies', 'lifecyclePolicies', 'attributeSyncPolicies'])
    if (!Array.isArray(value[field]) || value[field].length > 256)
      fail(`${field} must be a list of at most 256 scopes`);
  const accounts = new Set<string>(),
    lifecycle = new Set<string>();
  const sync = new Map<string, Set<string | null>>();
  for (const p of value.accountPolicies) {
    validatePolicy(p);
    if (accounts.has(p.accountType)) fail('Duplicate account policy');
    accounts.add(p.accountType);
  }
  for (const p of value.lifecyclePolicies) {
    validateLifecyclePolicy(p);
    const key = JSON.stringify([p.identityType, p.accountType]);
    if (lifecycle.has(key)) fail('Duplicate lifecycle scope');
    lifecycle.add(key);
  }
  for (const p of value.attributeSyncPolicies) {
    validateAttributeSyncPolicy(p);
    const identities = sync.get(p.accountType) ?? new Set<string | null>();
    if (
      identities.has(p.identityType) ||
      identities.has(null) ||
      (p.identityType === null && identities.size)
    )
      fail('Attribute sync scopes cannot overlap');
    identities.add(p.identityType);
    sync.set(p.accountType, identities);
  }
}
