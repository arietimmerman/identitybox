import { BadRequestException } from '@nestjs/common';
import { objectTypes, sourceKey } from '../../../../../contracts/application-object-types';
import type { CsvConfig } from './configuration';

import { MAX_RECORDS } from '../../connector.policy';
import { InventoryBatch, SourceAccount, SourceAuthorization } from '../../connector.types';

/** Strict delimited UTF-8 records, including escaped quotes and embedded newlines. */
export function parseCsv(text: string, delimiter: string): Record<string, string>[] {
  if (Buffer.byteLength(text, 'utf8') > 5 * 1024 * 1024)
    throw new BadRequestException('CSV must be at most 5 MiB');
  if (text.includes('\u0000') || text.includes('\ufffd'))
    throw new BadRequestException('CSV must be valid UTF-8 text');
  text = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const endField = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
    if (rows.length > MAX_RECORDS + 1) throw new BadRequestException('CSV has too many records');
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += c;
      continue;
    }
    if (c === delimiter) endField();
    else if (c === '\r' || c === '\n') {
      endRow();
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else if (c === '"' && !field && !closed) quoted = true;
    else {
      if (closed || c === '"') throw new BadRequestException('Malformed CSV quoting');
      field += c;
    }
  }
  if (quoted) throw new BadRequestException('Unclosed CSV quote');
  if (field || row.length || closed) endRow();
  const headers = rows.shift();
  if (
    !headers?.length ||
    headers.some((h) => !h.trim()) ||
    new Set(headers).size !== headers.length ||
    headers.length > 500
  )
    throw new BadRequestException('CSV requires unique, nonempty headers (maximum 500)');
  return rows.map((values, i) => {
    if (values.length !== headers.length)
      throw new BadRequestException(`CSV record ${i + 2} has the wrong number of columns`);
    return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
  });
}

export function csvSnapshot(text: string, config: CsvConfig): InventoryBatch {
  const rows = parseCsv(text, config.delimiter);
  // Empty uploads cannot accidentally retire an application's entire inventory.
  if (!rows.length) throw new BadRequestException('CSV must contain at least one account');
  for (const column of [
    config.idColumn,
    config.usernameColumn,
    config.statusColumn,
    config.groupsColumn,
    config.accountTypeColumn,
    ...(config.entitlementColumns ?? []).map((c) => c.column),
  ].filter(Boolean)) {
    if (!Object.hasOwn(rows[0], column!))
      throw new BadRequestException(`CSV is missing configured column: ${column}`);
  }
  const types = objectTypes(config);
  const columns =
    config.entitlementColumns ??
    (config.groupsColumn
      ? [{ type: 'group', column: config.groupsColumn, separator: config.groupSeparator! }]
      : []);
  if (columns.some((c) => !types.entitlements.some((t) => t.key === c.type)))
    throw new BadRequestException('Configure each CSV entitlement type first');
  const ids = new Set<string>();
  const groups = new Map<string, SourceAuthorization>();
  const memberships: InventoryBatch['memberships'] = [];
  const accounts = rows.map((attributes, index): SourceAccount => {
    const externalId = attributes[config.idColumn];
    const username = attributes[config.usernameColumn];
    const accountType = config.accountTypeColumn ? attributes[config.accountTypeColumn] : 'user';
    if (!types.accounts.some((t) => t.key === accountType))
      throw new BadRequestException(`CSV record ${index + 2} has an unknown account type`);
    const key = sourceKey(accountType, externalId);
    if (!externalId.trim() || !username.trim() || ids.has(key))
      throw new BadRequestException(
        `CSV record ${index + 2} has an empty or duplicate account ID, or empty username`,
      );
    ids.add(key);
    for (const column of columns)
      for (const value of new Set(
        attributes[column.column]
          .split(column.separator)
          .map((v) => v.trim())
          .filter(Boolean),
      )) {
        groups.set(sourceKey(column.type, value), {
          externalId: value,
          name: value,
          kind: column.type,
          attributes: { value },
        });
        memberships.push({
          account: externalId,
          accountType,
          authorization: value,
          entitlementType: column.type,
        });
        if (memberships.length > 100000)
          throw new BadRequestException('Too many entitlement memberships');
      }
    return {
      accountType,
      externalId,
      username,
      status: config.statusColumn
        ? attributes[config.statusColumn] === config.activeValue
          ? 'active'
          : 'disabled'
        : 'unknown',
      attributes,
    };
  });
  return { accounts, authorizations: [...groups.values()], memberships };
}
