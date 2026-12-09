import { BadRequestException } from '@nestjs/common';
import { AccountSchema, AccountSchemaAttribute, schemaPath } from '../../contracts/account-schema';
import { objectTypeKey } from '../../contracts/application-object-types';
type SchemaAccount = {
  accountType?: string;
  externalId: string;
  username: string;
  status: string;
  attributes: Record<string, unknown>;
};

const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
export function validateAccountSchema(value: unknown): asserts value is AccountSchema {
  if (!Array.isArray(value) || value.length > 50)
    throw new BadRequestException('Invalid account schema');
  const types = new Set<string>();
  for (const type of value) {
    if (
      !type ||
      !objectTypeKey(type.accountType) ||
      types.has(type.accountType) ||
      !Array.isArray(type.attributes) ||
      type.attributes.length > 500
    )
      throw new BadRequestException('Invalid account schema type');
    types.add(type.accountType);
    validateSchemaAttributes(type.attributes);
  }
}

export function validateSchemaAttributes(
  attributes: unknown,
  roots = ['username', 'externalId', 'status'],
): asserts attributes is AccountSchemaAttribute[] {
  if (!Array.isArray(attributes) || attributes.length > 500)
    throw new BadRequestException('Configure no more than 500 schema attributes');
  const paths = new Set<string>();
  for (const field of attributes) {
    if (
      !field ||
      !Array.isArray(field.path) ||
      !field.path.length ||
      field.path.length > 12 ||
      field.path.some(
        (p: unknown) => typeof p !== 'string' || !p.length || p.length > 256 || forbidden.has(p),
      ) ||
      !(
        (roots.includes(field.path[0]) && field.path.length === 1) ||
        (field.path[0] === 'attributes' && field.path.length > 1)
      ) ||
      typeof field.label !== 'string' ||
      !field.label.trim() ||
      field.label.length > 200 ||
      !['string', 'number', 'boolean', 'object', 'unknown'].includes(field.dataType) ||
      typeof field.multiValued !== 'boolean'
    )
      throw new BadRequestException('Invalid account schema attribute');
    const path = schemaPath(field.path);
    if (paths.has(path)) throw new BadRequestException('Duplicate account schema attribute');
    paths.add(path);
  }
}

/** Bounded union: absent/null values do not erase known types or manually configured fields. */
export function inferAccountSchema(
  accounts: SchemaAccount[],
  previous: AccountSchema = [],
): AccountSchema {
  const types = new Map(
    previous.map((type) => [
      type.accountType,
      new Map(type.attributes.map((field) => [schemaPath(field.path), structuredClone(field)])),
    ]),
  );
  const samples = new Map<string, number>();
  const observed = new Map<string, Set<string>>();
  for (const account of accounts) {
    const key = account.accountType ?? 'user';
    const count = samples.get(key) ?? 0;
    if (count >= 100) continue;
    samples.set(key, count + 1);
    if (!types.has(key)) types.set(key, new Map());
    const fields = types.get(key)!;
    const visit = (value: unknown, path: string[], depth = 0) => {
      if (
        depth > 10 ||
        (fields.size >= 500 && !fields.has(schemaPath(path))) ||
        path.some((p) => forbidden.has(p) || !p.length || p.length > 256)
      )
        return;
      const multiValued = Array.isArray(value);
      const values = multiValued ? value.slice(0, 100) : [value];
      const seenTypes = observed.get(JSON.stringify([key, path])) ?? new Set<string>();
      for (const item of values) {
        if (item === null || item === undefined) continue;
        const kind = typeof item;
        const next = ['string', 'number', 'boolean'].includes(kind)
          ? (kind as 'string' | 'number' | 'boolean')
          : 'object';
        seenTypes.add(next);
      }
      observed.set(JSON.stringify([key, path]), seenTypes);
      const dataType = (
        seenTypes.size === 1 ? [...seenTypes][0] : 'unknown'
      ) as AccountSchemaAttribute['dataType'];
      const name = schemaPath(path);
      const old = fields.get(name);
      fields.set(name, {
        path,
        label:
          old?.label ??
          path
            .slice(path[0] === 'attributes' ? 1 : 0)
            .join(' / ')
            .slice(0, 200),
        dataType:
          seenTypes.size > 1
            ? 'unknown'
            : old && old.dataType !== 'unknown'
              ? old.dataType === dataType || dataType === 'unknown'
                ? old.dataType
                : 'unknown'
              : dataType,
        multiValued: multiValued || !!old?.multiValued,
      });
      // Arrays are selectable as a whole; index paths would not be stable across accounts.
      if (!multiValued && value && typeof value === 'object')
        for (const [child, item] of Object.entries(value)) visit(item, [...path, child], depth + 1);
    };
    for (const name of ['externalId', 'username', 'status'] as const) visit(account[name], [name]);
    for (const [name, value] of Object.entries(account.attributes ?? {}))
      visit(value, ['attributes', name]);
  }
  return [...types].map(([accountType, fields]) => ({
    accountType,
    attributes: [...fields.values()].sort((a, b) =>
      schemaPath(a.path).localeCompare(schemaPath(b.path)),
    ),
  }));
}
