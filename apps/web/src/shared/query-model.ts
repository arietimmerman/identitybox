import type { Definition, Filter } from '../../../api/src/contracts/query';
export type { Definition, Filter } from '../../../api/src/contracts/query';
export type Field = {
  key: string;
  label: string;
  type: string;
  multi?: boolean;
  examples?: (string | number | boolean)[];
  operators: string[];
};
export type Dataset = {
  label: string;
  fields: Field[];
  relations: Record<string, { label: string; target: string; many: boolean }>;
};
export type Catalog = Record<string, Dataset>;
export const empty = (): Filter => ({ kind: 'all', children: [] });
export function initial(dataset = 'identities'): Definition {
  return {
    version: 1,
    dataset,
    filter: empty(),
    columns:
      dataset === 'accessRequests'
        ? ['id', 'createdAt', 'requesterName', 'action', 'status', 'items.count']
        : dataset === 'requestItems'
          ? [
              'id',
              'requesterName',
              'recipientName',
              'targetName',
              'applicationName',
              'action',
              'status',
              'approvals.count',
            ]
          : dataset === 'approvals'
            ? ['id', 'approverName', 'stepIndex', 'status', 'decidedAt', 'comment']
            : dataset === 'identities'
              ? ['displayName', 'email', 'status', 'accounts.count', 'roles.count']
              : dataset === 'accounts'
                ? [
                    'username',
                    'externalId',
                    'accountType',
                    'status',
                    'applicationName',
                    'identityName',
                    'manuallyCorrelated',
                  ]
                : dataset === 'workgroups'
                  ? ['name', 'description', 'members.count']
                  : ['name', 'status'],
    groups: [],
    measures: [],
    order: [],
  };
}
export type Results = {
  columns: { key: string; label: string; type: string }[];
  items: { id?: string; detailId?: string; values: Record<string, unknown> }[];
  total: number;
  offset: number;
  limit: number;
  unit: string;
  executedAt: string;
};
