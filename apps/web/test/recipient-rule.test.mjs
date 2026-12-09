import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scopeSummary } from '../src/features/access-requests/recipient-rule.ts';

const catalog = {
  identities: {
    fields: [
      { key: 'attr_encoded', label: 'Department (Employee)' },
      { key: 'enabled', label: 'Enabled' },
    ],
    relations: { accounts: { label: 'Accounts', target: 'accounts' } },
  },
  accounts: { fields: [{ key: 'status', label: 'Status' }], relations: {} },
};
test('permission summaries distinguish unrestricted, no matches, negation and related record scopes', () => {
  assert.equal(scopeSummary({ kind: 'all', children: [] }, catalog), 'All active people');
  assert.equal(scopeSummary({ kind: 'any', children: [] }, catalog), 'No people');
  assert.equal(
    scopeSummary({ kind: 'condition', field: 'attr_encoded', op: 'eq', value: 'Finance' }, catalog),
    'Department (Employee) is Finance',
  );
  assert.equal(
    scopeSummary({ kind: 'condition', field: 'enabled', op: 'eq', value: false }, catalog),
    'Enabled is false',
  );
  assert.equal(
    scopeSummary(
      { kind: 'not', children: [{ kind: 'condition', field: 'enabled', op: 'eq', value: true }] },
      catalog,
    ),
    'Not (Enabled is true)',
  );
  assert.equal(
    scopeSummary(
      {
        kind: 'relation',
        relation: 'accounts',
        mode: 'count',
        op: 'gte',
        value: 0,
        filter: { kind: 'all', children: [] },
      },
      catalog,
    ),
    'Accounts: at least 0 matching records',
  );
  assert.equal(
    scopeSummary(
      {
        kind: 'relation',
        relation: 'accounts',
        mode: 'any',
        filter: { kind: 'condition', field: 'status', op: 'eq', value: 'active' },
      },
      catalog,
    ),
    'Accounts: at least one matching record: Status is active',
  );
  assert.equal(
    scopeSummary(
      { kind: 'condition', field: 'retired_internal_key', op: 'eq', value: 'x' },
      catalog,
    ),
    'Identity conditions',
  );
});
