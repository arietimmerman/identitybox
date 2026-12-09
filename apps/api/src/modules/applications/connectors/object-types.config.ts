import { validateAuthoritativeSource } from '../authoritative-source.config';
import { validateCorrelation } from '../correlation.config';
import { validateSchemaAttributes } from '../account-schema';
import { BadRequestException } from '@nestjs/common';
import { objectTypeKey } from '../../../contracts/application-object-types';
import { type NamedConnection, object, validateWebOperations } from './remote-config';

export function validateObjectTypes(
  value: unknown,
  baseUrl?: string,
  nativeEntra = false,
  connections?: Record<string, NamedConnection>,
) {
  const fail = (message: string): never => {
    throw new BadRequestException(message);
  };
  if (!object(value) || Object.keys(value).some((k) => !['accounts', 'entitlements'].includes(k)))
    fail('Invalid object types');
  for (const category of ['accounts', 'entitlements']) {
    const rows = (value as any)[category];
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 50)
      fail('Configure between 1 and 50 types in each category');
    const keys = new Set<string>();
    for (const row of rows) {
      if (
        !object(row) ||
        Object.keys(row).some(
          (k) =>
            ![
              'key',
              'label',
              'operations',
              'correlate',
              'collection',
              'accountKind',
              'schema',
              'identityTypes',
              'identitySource',
              'correlation',
              'accountTypes',
              'accountOperations',
            ].includes(k),
        ) ||
        !objectTypeKey(row.key) ||
        keys.has(row.key) ||
        typeof row.label !== 'string' ||
        !row.label.trim() ||
        row.label.length > 120 ||
        (row.correlate !== undefined &&
          (category !== 'accounts' || typeof row.correlate !== 'boolean'))
      )
        fail('Types require unique lowercase keys and a display name');
      if (
        row.accountKind !== undefined &&
        (category !== 'accounts' || !['personal', 'service', 'shared'].includes(row.accountKind))
      )
        fail('Invalid account purpose');
      if (row.collection !== undefined) {
        const allowed =
          category === 'accounts'
            ? ['entra-service-principals']
            : ['entra-directory-roles', 'entra-licenses'];
        if (
          row.key === (category === 'accounts' ? 'user' : 'group') ||
          !nativeEntra ||
          baseUrl !== 'https://graph.microsoft.com/v1.0' ||
          !allowed.includes(row.collection) ||
          rows.some(
            (other: { collection?: unknown }) =>
              other !== row && other.collection === row.collection,
          )
        )
          fail('Choose a unique supported collection for this connector');
        if (row.operations?.aggregate)
          fail('Choose a built-in collection or a custom import operation');
      }
      if (row.schema !== undefined) {
        if (category !== 'entitlements') fail('Account schemas belong in accountSchema');
        validateSchemaAttributes(row.schema, ['externalId', 'name', 'description', 'status']);
      }
      for (const field of ['identityTypes', 'accountTypes'] as const) {
        const values = row[field];
        if (
          values !== undefined &&
          ((field === 'identityTypes' ? category !== 'accounts' : category !== 'entitlements') ||
            !Array.isArray(values) ||
            values.length > 50 ||
            new Set(values).size !== values.length ||
            values.some((key: unknown) => !objectTypeKey(key)) ||
            (field === 'accountTypes' &&
              values.some(
                (key: string) => !(value as any).accounts.some((t: any) => t.key === key),
              )))
        )
          fail('Choose valid compatible types');
      }
      if (row.accountOperations !== undefined) {
        if (category !== 'entitlements' || !baseUrl || !object(row.accountOperations))
          fail('Invalid account assignment operations');
        for (const [key, operations] of Object.entries(row.accountOperations)) {
          if (!(value as any).accounts.some((t: any) => t.key === key))
            fail('Unknown assignment account type');
          validateWebOperations(baseUrl!, operations, connections);
          if (
            Object.keys(operations as object).some(
              (action) => !['assign', 'unassign'].includes(action),
            )
          )
            fail('Only assign and unassign are supported per account type');
        }
      }
      if (row.identitySource !== undefined) {
        if (category !== 'accounts') fail('Identity sources belong to account types');
        validateAuthoritativeSource(row.identitySource);
        if (row.identitySource.accountType && row.identitySource.accountType !== row.key)
          fail('Identity source must use its account type');
      }
      if (row.correlation !== undefined) {
        if (category !== 'accounts') fail('Correlation belongs to account types');
        validateCorrelation(row.correlation);
      }
      keys.add(row.key);
      if (row.operations !== undefined) {
        if (!baseUrl) fail('Type operations require a remote connection');
        validateWebOperations(baseUrl!, row.operations, connections);
        const allowed =
          category === 'accounts'
            ? ['aggregate', 'create', 'update', 'enable', 'disable', 'delete']
            : ['aggregate', 'assign', 'unassign'];
        if (Object.keys(row.operations).some((k) => !allowed.includes(k)))
          fail('Operation does not belong to this object category');
      }
    }
    // The default resources retain their stable identity across connector presets.
    if (!keys.has(category === 'accounts' ? 'user' : 'group'))
      fail('Keep the default user and group types; their labels can be changed');
  }
}
