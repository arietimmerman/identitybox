import { z } from 'zod';
import { defineOperation } from './operation';

const optionalText = (max: number) => z.string().max(max).optional();
const offset = z.coerce.number().int().min(0).max(10000000).default(0);
const limit = z.coerce.number().int().min(1).max(100).default(25);
const search = optionalText(200);
export const identityQuery = z.strictObject({
  ownerIdentityId: z.uuid().optional(),
  ownerWorkgroupId: z.uuid().optional(),
  category: z.enum(['person', 'workload', 'device', 'other']).optional(),
  ownership: z.enum(['missing', 'inactive']).optional(),
  filter: optionalText(16000),
  search,
  kind: optionalText(64),
  status: optionalText(64),
  source: optionalText(200),
  applicationId: z.uuid().optional(),
  hasAccounts: z.enum(['yes', 'no']).optional(),
  sort: z.enum(['displayName', 'email', 'createdAt']).default('displayName'),
  direction: z.enum(['ASC', 'DESC']).default('ASC'),
  offset,
  limit,
});
export const identityAttributeValuesQuery = z.strictObject({
  attribute: z.string().max(200),
  search,
});
export const identityAccessQuery = z.strictObject({
  roleId: z.uuid().optional(),
  view: z.enum(['access', 'roles']).default('access'),
  search: z.string().max(200).default(''),
  state: z
    .enum(['all', 'observed', 'missing', 'inactive', 'unassigned', 'attention', 'desired', 'gap'])
    .default('all'),
  offset,
  limit,
});
export const identityWriteBody = z.strictObject({
  displayName: z.string().min(1).max(500),
  email: z.string().max(500).nullish(),
  kind: optionalText(64),
  status: optionalText(64),
  managerId: z.uuid().nullish(),
  ownerIdentityId: z.uuid().nullish(),
  ownerWorkgroupId: z.uuid().nullish(),
  source: z.string().max(500).nullish(),
  externalId: z.string().max(500).nullish(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  version: z.number().int().min(1).optional(),
});
const empty = z.strictObject({});
const id = z.strictObject({ id: z.uuid() });
const noBody = empty.optional();
const base = { permission: 'tenant-admin' as const, params: empty, query: empty, body: noBody };
export const identityOperations = {
  list: defineOperation({ ...base, method: 'GET', path: 'identities', query: identityQuery }),
  create: defineOperation({ ...base, method: 'POST', path: 'identities', body: identityWriteBody }),
  update: defineOperation({
    ...base,
    method: 'PUT',
    path: 'identities/:id',
    params: id,
    body: identityWriteBody.extend({ version: z.number().int().min(1) }),
  }),
  detail: defineOperation({ ...base, method: 'GET', path: 'identities/:id', params: id }),
  refresh: defineOperation({ ...base, method: 'POST', path: 'identities/:id/refresh', params: id }),
  ownershipTasks: defineOperation({
    ...base,
    method: 'GET',
    path: 'identities/ownership-tasks',
    query: identityQuery,
  }),
  options: defineOperation({ ...base, method: 'GET', path: 'identities/options' }),
  attributeValues: defineOperation({
    ...base,
    method: 'GET',
    path: 'identities/attribute-values',
    query: identityAttributeValuesQuery,
  }),
  access: defineOperation({
    ...base,
    method: 'GET',
    path: 'identities/:id/access',
    params: id,
    query: identityAccessQuery,
  }),
};
export type IdentityQuery = z.output<typeof identityQuery>;
export type IdentityAccessQuery = z.output<typeof identityAccessQuery>;
export type IdentityAttributeValuesQuery = z.output<typeof identityAttributeValuesQuery>;
export type IdentityWriteBody = z.output<typeof identityWriteBody>;
