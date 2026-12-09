import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import {
  addAttributes,
  baseCatalog,
  compile,
  csvCell,
  Definition,
  emptyFilter,
  parseExpression,
  printExpression,
} from '../../src/modules/reporting/query';
const definition = (expression = 'true'): Definition => ({
  version: 1,
  dataset: 'identities',
  filter: parseExpression(expression),
  columns: ['displayName', 'accounts.count', 'roles.count'],
  groups: [],
  measures: [],
  order: [],
});
test('expression precedence and visual round trips preserve relation scopes and values', () => {
  for (const text of [
    'status = "inactive" AND accounts.any(status = "active" AND application.any(name = "HR"))',
    'roles.count(true) >= 2 OR NOT (email empty)',
    'accounts.none(true)',
    'true',
    'false',
    'email in ["a", "b"]',
    'email isNull',
    'NOT (status = "active" OR email contains "a\\\"b")',
  ]) {
    const ast = parseExpression(text);
    assert.deepEqual(parseExpression(printExpression(ast)), ast);
    compile(definition(text), baseCatalog(), 'tenant');
  }
  const ast = parseExpression('status = "active" OR status = "inactive" AND email notEmpty');
  assert.equal(ast.kind, 'any');
  assert.equal('children' in ast && ast.children[1].kind, 'all');
});
test('expressions reject execution, trailing tokens, invalid literals and excessive nesting', () => {
  for (const text of [
    'status = "a"; DROP TABLE identities',
    'email = process.env.SECRET',
    'name = undefined',
    'email = "bad\\q"',
    '('.repeat(30) + 'true' + ')'.repeat(30),
    'true trailing',
    'accounts.all(true)',
  ])
    assert.throws(() => parseExpression(text));
});
test('compiler uses same-record EXISTS and parameterizes values without joining root rows', () => {
  const q = compile(
    definition(
      'accounts.any(status = "active" AND username contains "100%_") AND roles.none(name = "Admin")',
    ),
    baseCatalog(),
    'tenant',
  );
  assert.match(q.sql, /EXISTS \(SELECT 1 FROM accounts_with_observation r/);
  assert.match(q.sql, /NOT EXISTS/);
  assert.ok(!q.sql.includes('100%'));
  assert.ok(q.params.includes('%100\\%\\_%'));
  assert.ok(q.params.includes('Admin'));
  assert.match(q.sql, /root.tenant_id=\$1/);
  assert.match(q.sql, /r1.tenant_id=root.tenant_id/);
  assert.ok(!q.sql.includes(' JOIN accounts '));
});
test('catalog excludes secrets and rejects arbitrary identifiers and stale fields', () => {
  for (const field of [
    'connectorConfig',
    'attributes.password',
    'name;drop',
    '__proto__',
    'missingAttribute',
  ])
    assert.throws(() =>
      compile({ ...definition(), dataset: 'applications', columns: [field] }, baseCatalog(), 't'),
    );
  assert.throws(() => compile({ ...definition(), dataset: 'constructor' }, baseCatalog(), 't'));
  assert.throws(() => compile(definition('constructor.any(true)'), baseCatalog(), 't'));
});
test('typed attributes preserve zero and false, bind keys and enforce operator types', () => {
  const catalog = baseCatalog();
  addAttributes(catalog, [
    {
      identity_type: 'human',
      key: 'cost',
      display_name: 'Cost',
      data_type: 'number',
      multi_valued: false,
    },
    {
      identity_type: 'human',
      key: 'enabled',
      display_name: 'Enabled',
      data_type: 'boolean',
      multi_valued: false,
    },
    {
      identity_type: 'human',
      key: 'tags',
      display_name: 'Tags',
      data_type: 'string',
      multi_valued: true,
    },
  ]);
  const attrs = catalog.identities.fields.filter((f) => f.key.startsWith('attr_'));
  for (const [i, value] of [0, false, 'hello'].entries()) {
    const d = definition();
    d.filter = { kind: 'condition', field: attrs[i].key, op: i === 2 ? 'has' : 'eq', value };
    const q = compile(d, catalog, 't');
    assert.ok(q.params.includes(i === 2 ? '["hello"]' : value));
    assert.match(q.sql, /CASE WHEN/);
  }
  assert.throws(() =>
    compile(
      {
        ...definition(),
        filter: { kind: 'condition', field: attrs[0].key, op: 'contains', value: '2' },
      },
      catalog,
      't',
    ),
  );
  assert.throws(() => compile(definition('createdAt > "not-a-date"'), catalog, 't'));
});
test('detail output retains parents and prevents multiple collection expansion', () => {
  const d = definition();
  d.detail = { path: 'accounts.application', filter: emptyFilter() };
  d.columns = ['displayName', 'detail.name'];
  const q = compile(d, baseCatalog(), 't');
  assert.match(q.sql, /LEFT JOIN accounts/);
  assert.match(q.sql, /LEFT JOIN applications/);
  assert.match(q.order, /root.id ASC,\s*d0.id ASC NULLS LAST,\s*d1.id ASC NULLS LAST/);
  assert.throws(() =>
    compile(
      { ...d, detail: { path: 'accounts.entitlements', filter: emptyFilter() } },
      baseCatalog(),
      't',
    ),
  );
  assert.throws(() => compile({ ...definition(), columns: ['detail.name'] }, baseCatalog(), 't'));
});
test('summary supports distinct roots and independent collection counts', () => {
  const d = definition();
  d.groups = ['status'];
  d.measures = [{ op: 'distinct' }, { op: 'sum', field: 'accounts.count' }];
  const q = compile(d, baseCatalog(), 't');
  assert.match(q.sql, /count\(DISTINCT root.id\)/);
  assert.match(q.sql, /sum\(\(SELECT count\(\*\) FROM accounts/);
  assert.match(q.sql, /GROUP BY root."status"/);
  assert.throws(() =>
    compile({ ...d, measures: [{ op: 'avg', field: 'displayName' }] }, baseCatalog(), 't'),
  );
});
test('limits and sorting fail closed', () => {
  assert.throws(() =>
    compile({ ...definition(), columns: Array(31).fill('id') }, baseCatalog(), 't'),
  );
  assert.throws(() =>
    compile({ ...definition(), order: [{ field: 'nope', direction: 'ASC' }] }, baseCatalog(), 't'),
  );
  assert.throws(() => compile(definition('roles.count(true) >= -1'), baseCatalog(), 't'));
  assert.throws(() =>
    compile(
      {
        ...definition(),
        filter: {
          kind: 'all',
          children: Array(51).fill({
            kind: 'condition',
            field: 'status',
            op: 'eq',
            value: 'active',
          }),
        },
      },
      baseCatalog(),
      't',
    ),
  );
});
test('CSV safely escapes formulas, quotes, commas, newlines and collections', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell(' a,b\nc'), '" a,b\nc"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(false), '"false"');
  assert.equal(csvCell(0), '"0"');
  assert.equal(csvCell('\t=1'), '"\'\t=1"');
});
test('numeric expressions round trip exponent notation and dates reject normalized invalid days', () => {
  const catalog = baseCatalog();
  addAttributes(catalog, [
    {
      identity_type: 'human',
      key: 'amount',
      display_name: 'Amount',
      data_type: 'number',
      multi_valued: false,
    },
  ]);
  const key = catalog.identities.fields.at(-1)!.key;
  for (const value of [1e21, 1e-8, -1.2e25]) {
    const ast = parseExpression(`${key} = ${value}`);
    assert.deepEqual(parseExpression(printExpression(ast)), ast);
    compile({ ...definition(), filter: ast }, catalog, 't');
  }
  assert.throws(() => compile(definition('createdAt = "2026-02-31"'), catalog, 't'));
});
test('projection validation does not leave unused SQL parameters', () => {
  const catalog = baseCatalog();
  addAttributes(catalog, [
    {
      identity_type: 'human',
      key: 'amount',
      display_name: 'Amount',
      data_type: 'number',
      multi_valued: false,
    },
  ]);
  const key = catalog.identities.fields.at(-1)!.key;
  for (const groups of [[], [key]]) {
    const q = compile(
      {
        ...definition(),
        columns: [key],
        groups,
        measures: groups.length ? [{ op: 'distinct' }] : [],
      },
      catalog,
      't',
    );
    const indexes = new Set([...q.sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    assert.deepEqual(
      [...indexes].sort((a, b) => a - b),
      Array.from({ length: q.params.length }, (_, i) => i + 1),
    );
  }
});

test('request reporting scopes every relationship and keeps requested target types distinct', () => {
  const d: Definition = {
    ...definition(),
    dataset: 'accessRequests',
    columns: ['id', 'requesterName', 'items.count'],
    filter: parseExpression(
      'items.any(recipient.any(displayName = "Alice") AND approvals.any(status = "pending" AND approver.any(email = "approver@example.test")))',
    ),
  };
  const q = compile(d, baseCatalog(), 'tenant');
  assert.match(q.sql, /FROM access_requests root/);
  assert.match(q.sql, /FROM access_request_items/);
  assert.match(q.sql, /FROM access_approvals/);
  assert.match(q.sql, /tenant_id=root.tenant_id/);
  assert.ok(q.params.includes('Alice'));
  assert.ok(!q.sql.includes('approver@example.test'));
  for (const [relation, type] of [
    ['role', 'role'],
    ['entitlement', 'authorization'],
  ]) {
    const item = compile(
      {
        ...d,
        dataset: 'requestItems',
        columns: ['recipientName', 'targetName', 'requestId'],
        filter: parseExpression(`${relation}.any(name = "Admin")`),
      },
      baseCatalog(),
      'tenant',
    );
    assert.ok(item.sql.includes(`root.target_${type}_id`));
    assert.match(item.sql, /i.tenant_id=root.tenant_id/);
  }
  compile(
    {
      ...d,
      dataset: 'approvals',
      columns: ['approverName', 'decidedAt', 'comment', 'itemId'],
      filter: parseExpression('item.any(request.any(action = "remove"))'),
    },
    baseCatalog(),
    'tenant',
  );
});

test('request directory query retains one row per recipient and access item with request context', () => {
  const d: Definition = {
    version: 1,
    dataset: 'requestItems',
    filter: parseExpression(
      'request.any(status = "pending") AND (requesterEmail contains "example" OR recipientEmail contains "example" OR targetName contains "Admin")',
    ),
    detail: { path: 'request', filter: emptyFilter() },
    columns: [
      'id',
      'requestId',
      'requesterName',
      'requesterEmail',
      'recipientName',
      'recipientEmail',
      'targetName',
      'applicationName',
      'targetType',
      'action',
      'status',
      'detail.status',
      'detail.createdAt',
      'detail.comment',
    ],
    groups: [],
    measures: [],
    order: [
      { field: 'detail.createdAt', direction: 'DESC' },
      { field: 'id', direction: 'DESC' },
    ],
  };
  const q = compile(d, baseCatalog(), 'tenant');
  assert.match(q.sql, /FROM access_request_items root/);
  assert.match(q.sql, /i.tenant_id=root.tenant_id/);
  assert.match(q.sql, /app.tenant_id=t.tenant_id/);
  assert.match(q.sql, /app.id=t.application_id/);
  assert.ok(q.params.includes('%example%'));
  assert.equal(q.columns.length, d.columns.length);
});

test('account searches compile correlation provenance and account type with tenant-scoped identity links', () => {
  const d = definition();
  d.dataset = 'accounts';
  d.columns = ['username', 'accountType', 'manuallyCorrelated', 'identity.count'];
  d.filter = parseExpression(
    'manuallyCorrelated = true AND accountType = "service" AND identity.any(true)',
  );
  const q = compile(d, baseCatalog(), 'tenant');
  assert.match(q.sql, /"manually_correlated"/);
  assert.match(q.sql, /"account_type"/);
  assert.match(q.sql, /tenant_id=root.tenant_id/);
  assert.ok(q.params.includes('service'));
});

test('workgroup reporting exposes members and ownership through tenant-scoped relationships', () => {
  const d = definition();
  d.dataset = 'workgroups';
  d.columns = [
    'name',
    'description',
    'members.count',
    'applications.count',
    'roles.count',
    'entitlements.count',
  ];
  d.filter = parseExpression(
    'members.any(email contains "example.test") AND applications.any(status = "active")',
  );
  const q = compile(d, baseCatalog(), 'tenant');
  assert.match(q.sql, /FROM workgroups root/);
  assert.match(q.sql, /FROM workgroup_members b WHERE b.tenant_id=root.tenant_id/);
  assert.match(q.sql, /owner_workgroup_id=root.id/);
  assert.match(q.sql, /tenant_id=root.tenant_id/);
  const identities = compile(
    definition('workgroups.any(name = "Owners")'),
    baseCatalog(),
    'tenant',
  );
  assert.match(identities.sql, /workgroup_members/);
  assert.ok(identities.params.includes('Owners'));
  for (const dataset of ['applications', 'roles', 'entitlements']) {
    const owned = {
      ...definition(),
      dataset,
      columns: ['name'],
      filter: parseExpression('ownerWorkgroup.any(members.any(status = "active"))'),
    };
    assert.match(compile(owned, baseCatalog(), 'tenant').sql, /workgroup_members/);
  }
});

test('account name columns use tenant-scoped lookups and remain filterable and sortable', () => {
  const d = {
    ...definition(),
    dataset: 'accounts',
    columns: ['username', 'identityName', 'applicationName'],
    filter: parseExpression('identityName contains "Alice" AND applicationName = "Payroll"'),
    order: [{ field: 'identityName', direction: 'ASC' as const }],
  };
  const q = compile(d, baseCatalog(), 'tenant');
  assert.match(q.sql, /i.tenant_id=root.tenant_id AND i.id=root.identity_id/);
  assert.match(q.sql, /app.tenant_id=root.tenant_id AND app.id=root.application_id/);
  assert.ok(q.params.includes('%Alice%'));
  assert.ok(q.params.includes('Payroll'));
  assert.ok(!q.sql.includes('Payroll'));
});
