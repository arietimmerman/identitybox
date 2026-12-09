/** Account paths use the same escaped segments as correlation and transform mappings. */
export type AccountSchemaAttribute = {
  path: string[];
  label: string;
  dataType: 'string' | 'number' | 'boolean' | 'object' | 'unknown';
  multiValued: boolean;
};
export type AccountSchema = { accountType: string; attributes: AccountSchemaAttribute[] }[];
export const schemaPath = (path: string[]) =>
  path.map((part) => part.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
export const parseSchemaPath = (path: string) =>
  path.split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
export function accountAttributeOptions(schema: AccountSchema = [], accountType?: string) {
  const fields = new Map<string, AccountSchemaAttribute>();
  for (const type of schema) {
    if (accountType && type.accountType !== accountType) continue;
    for (const attribute of type.attributes) fields.set(schemaPath(attribute.path), attribute);
  }
  return [...fields.values()].sort((a, b) => schemaPath(a.path).localeCompare(schemaPath(b.path)));
}
