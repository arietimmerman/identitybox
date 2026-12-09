// JSON-compatible objects; keep this non-recursive for TypeORM's deep partial types.
export type AttributeValues = Record<string, unknown>;

export type IdentityAttributeType = 'string' | 'number' | 'boolean' | 'object';
