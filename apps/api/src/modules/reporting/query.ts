import type { Definition, Filter } from '../../contracts/query';
export type { Definition, Filter } from '../../contracts/query';
/** Reporting has its own allowlisted model. Never accept SQL identifiers from clients. */
export type Field = {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'date';
  multi?: boolean;
  examples?: (string | number | boolean)[];
  sql: (alias: string, bind: (v: unknown) => string) => string;
};

export type Relation = {
  label: string;
  target: string;
  many: boolean;
  link: (parent: string, child: string) => string;
};

export type Dataset = {
  label: string;
  table: string;
  fields: Field[];
  relations: Record<string, Relation>;
};

export type Catalog = Record<string, Dataset>;

export const emptyFilter = (): Filter => ({ kind: 'all', children: [] });

export function baseCatalog(): Catalog {
  const fields = (items: string[]): Field[] =>
    items.map((item) => {
      const [key, type = 'string', column = key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())] =
        item.split(':');
      return {
        key,
        label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
        type: type as Field['type'],
        sql: (a) => `${a}."${column}"${key === 'id' ? '::text' : ''}`,
      };
    });
  const common = ['id', 'createdAt:date', 'updatedAt:date'];
  const catalog: Catalog = {
    accessRequests: {
      label: 'Access requests',
      table: 'access_requests',
      fields: fields([...common, 'action', 'status', 'comment']),
      relations: {},
    },
    requestItems: {
      label: 'Access request items',
      table: 'access_request_items',
      fields: fields([
        ...common,
        'action',
        'targetType',
        'status',
        'reason',
        'currentStep:number',
        'fulfillmentNote',
      ]),
      relations: {},
    },
    approvals: {
      label: 'Access approvals',
      table: 'access_approvals',
      fields: fields([...common, 'stepIndex:number', 'status', 'comment', 'decidedAt:date']),
      relations: {},
    },
    identities: {
      label: 'Identities',
      table: 'identities',
      fields: fields([...common, 'displayName', 'email', 'kind', 'status', 'source', 'externalId']),
      relations: {},
    },
    accounts: {
      label: 'Accounts',
      table: 'accounts_with_observation',
      fields: fields([
        ...common,
        'username',
        'externalId',
        'kind',
        'status',
        'lastObservedAt:date',
        'accountType',
        'manuallyCorrelated:boolean',
      ]),
      relations: {},
    },
    workgroups: {
      label: 'Workgroups',
      table: 'workgroups',
      fields: fields([...common, 'name', 'description']),
      relations: {},
    },
    roles: {
      label: 'Roles',
      table: 'roles',
      fields: fields([...common, 'name', 'description', 'kind', 'status']),
      relations: {},
    },
    entitlements: {
      label: 'Entitlements',
      table: 'authorizations',
      fields: fields([...common, 'name', 'description', 'kind', 'status', 'privileged:boolean']),
      relations: {},
    },
    applications: {
      label: 'Applications',
      table: 'applications',
      fields: fields([...common, 'name', 'description', 'status']),
      relations: {},
    },
  };
  const direct = (
    from: string,
    key: string,
    target: string,
    label: string,
    many: boolean,
    parentColumn: string,
    childColumn: string,
  ) => {
    catalog[from].relations[key] = {
      target,
      label,
      many,
      link: (p, c) => `${c}.${childColumn}=${p}.${parentColumn}`,
    };
  };
  direct(
    'accessRequests',
    'requester',
    'identities',
    'Requester',
    false,
    'requester_identity_id',
    'id',
  );
  direct('accessRequests', 'items', 'requestItems', 'Requested items', true, 'id', 'request_id');
  direct(
    'identities',
    'requests',
    'accessRequests',
    'Requests submitted',
    true,
    'id',
    'requester_identity_id',
  );
  direct(
    'identities',
    'requestedAccess',
    'requestItems',
    'Access requested for identity',
    true,
    'id',
    'identity_id',
  );
  direct('requestItems', 'request', 'accessRequests', 'Request', false, 'request_id', 'id');
  direct('requestItems', 'recipient', 'identities', 'Recipient', false, 'identity_id', 'id');
  direct('requestItems', 'approvals', 'approvals', 'Approvals', true, 'id', 'item_id');
  direct('approvals', 'item', 'requestItems', 'Requested item', false, 'item_id', 'id');
  direct('approvals', 'approver', 'identities', 'Approver', false, 'approver_identity_id', 'id');
  direct(
    'identities',
    'approvals',
    'approvals',
    'Approval assignments',
    true,
    'id',
    'approver_identity_id',
  );
  for (const [key, target, type] of [
    ['role', 'roles', 'role'],
    ['entitlement', 'entitlements', 'authorization'],
  ]) {
    direct(
      'requestItems',
      key,
      target,
      key === 'role' ? 'Requested role' : 'Requested entitlement',
      false,
      'target_role_id',
      'id',
    );
    const relation = catalog.requestItems.relations[key];
    relation.link = (p, c) => `${p}.target_${type}_id=${c}.id`;
    catalog[target].relations.requestItems = {
      target: 'requestItems',
      label: 'Access request items',
      many: true,
      link: (p, c) => `${c}.target_${type}_id=${p}.id`,
    };
  }
  const identityName = (column: string) => (a: string) =>
    `(SELECT i.display_name FROM identities i WHERE i.tenant_id=${a}.tenant_id AND i.id=${a}.${column})`;
  catalog.accounts.fields.push(
    {
      key: 'identityName',
      label: 'Linked identity',
      type: 'string',
      sql: identityName('identity_id'),
    },
    {
      key: 'applicationName',
      label: 'Application',
      type: 'string',
      sql: (a) =>
        `(SELECT app.name FROM applications app WHERE app.tenant_id=${a}.tenant_id AND app.id=${a}.application_id)`,
    },
  );
  catalog.accessRequests.fields.push({
    key: 'requesterName',
    label: 'Requester',
    type: 'string',
    sql: identityName('requester_identity_id'),
  });
  catalog.requestItems.fields.push(
    { key: 'recipientName', label: 'Recipient', type: 'string', sql: identityName('identity_id') },
    {
      key: 'targetName',
      label: 'Requested access',
      type: 'string',
      sql: (a) =>
        `(CASE WHEN ${a}.target_role_id IS NOT NULL THEN (SELECT t.name FROM roles t WHERE t.tenant_id=${a}.tenant_id AND t.id=${a}.target_role_id) ELSE (SELECT t.name FROM authorizations t WHERE t.tenant_id=${a}.tenant_id AND t.id=${a}.target_authorization_id) END)`,
    },
  );
  catalog.requestItems.fields.push({
    key: 'applicationName',
    label: 'Application',
    type: 'string',
    sql: (a) =>
      `(SELECT app.name FROM authorizations t JOIN applications app ON app.tenant_id=t.tenant_id AND app.id=t.application_id WHERE t.tenant_id=${a}.tenant_id AND t.id=${a}.target_authorization_id)`,
  });
  catalog.requestItems.fields.push(
    {
      key: 'requesterName',
      label: 'Requester',
      type: 'string',
      sql: (a) =>
        `(SELECT i.display_name FROM access_requests r JOIN identities i ON i.tenant_id=r.tenant_id AND i.id=r.requester_identity_id WHERE r.tenant_id=${a}.tenant_id AND r.id=${a}.request_id)`,
    },
    {
      key: 'workflowStepCount',
      label: 'Workflow steps',
      type: 'number',
      sql: (a) => `jsonb_array_length(${a}.workflow_steps)`,
    },
  );
  catalog.accessRequests.fields.push({
    key: 'requesterEmail',
    label: 'Requester email',
    type: 'string',
    sql: (a) =>
      `(SELECT i.email FROM identities i WHERE i.tenant_id=${a}.tenant_id AND i.id=${a}.requester_identity_id)`,
  });
  catalog.requestItems.fields.push(
    {
      key: 'requesterEmail',
      label: 'Requester email',
      type: 'string',
      sql: (a) =>
        `(SELECT i.email FROM access_requests r JOIN identities i ON i.tenant_id=r.tenant_id AND i.id=r.requester_identity_id WHERE r.tenant_id=${a}.tenant_id AND r.id=${a}.request_id)`,
    },
    {
      key: 'recipientEmail',
      label: 'Recipient email',
      type: 'string',
      sql: (a) =>
        `(SELECT i.email FROM identities i WHERE i.tenant_id=${a}.tenant_id AND i.id=${a}.identity_id)`,
    },
  );
  catalog.approvals.fields.push({
    key: 'approverName',
    label: 'Approver',
    type: 'string',
    sql: identityName('approver_identity_id'),
  });
  for (const [dataset, key, column] of [
    ['accessRequests', 'requesterIdentityId', 'requester_identity_id'],
    ['requestItems', 'requestId', 'request_id'],
    ['requestItems', 'identityId', 'identity_id'],
    ['requestItems', 'targetId', 'target_id'],
    ['requestItems', 'workflowId', 'workflow_id'],
    ['approvals', 'itemId', 'item_id'],
    ['approvals', 'approverIdentityId', 'approver_identity_id'],
  ])
    catalog[dataset].fields.push({
      key,
      label: key.replace(/([A-Z])/g, ' $1'),
      type: 'string',
      sql: (a) => `${a}.${column}::text`,
    });
  direct('identities', 'accounts', 'accounts', 'Accounts', true, 'id', 'identity_id');
  direct('identities', 'manager', 'identities', 'Manager', false, 'manager_id', 'id');
  direct('accounts', 'identity', 'identities', 'Identity', false, 'identity_id', 'id');
  direct('accounts', 'application', 'applications', 'Application', false, 'application_id', 'id');
  direct('applications', 'accounts', 'accounts', 'Accounts', true, 'id', 'application_id');
  direct(
    'applications',
    'entitlements',
    'entitlements',
    'Entitlements',
    true,
    'id',
    'application_id',
  );
  direct(
    'entitlements',
    'application',
    'applications',
    'Application',
    false,
    'application_id',
    'id',
  );
  const bridge = (
    from: string,
    key: string,
    target: string,
    label: string,
    table: string,
    left: string,
    right: string,
    active = false,
  ) => {
    catalog[from].relations[key] = {
      target,
      label,
      many: true,
      link: (p, c) =>
        `EXISTS (SELECT 1 FROM ${table} b WHERE b.tenant_id=${p}.tenant_id AND b.${left}=${p}.id AND b.${right}=${c}.id${active ? " AND b.status='active' AND b.valid_from<=now() AND (b.valid_until IS NULL OR b.valid_until>now())" : ''})`,
    };
  };
  bridge(
    'workgroups',
    'members',
    'identities',
    'Members',
    'workgroup_members',
    'workgroup_id',
    'identity_id',
  );
  bridge(
    'identities',
    'workgroups',
    'workgroups',
    'Workgroups',
    'workgroup_members',
    'identity_id',
    'workgroup_id',
  );
  for (const dataset of ['applications', 'roles', 'entitlements']) {
    direct('workgroups', dataset, dataset, `Owned ${dataset}`, true, 'id', 'owner_workgroup_id');
    direct(
      dataset,
      'ownerWorkgroup',
      'workgroups',
      'Owner workgroup',
      false,
      'owner_workgroup_id',
      'id',
    );
  }
  bridge(
    'identities',
    'assignedRoles',
    'roles',
    'Assigned roles (current)',
    'role_assignments',
    'identity_id',
    'role_id',
    true,
  );
  bridge(
    'roles',
    'assignedIdentities',
    'identities',
    'Direct members (current)',
    'role_assignments',
    'role_id',
    'identity_id',
    true,
  );
  bridge(
    'identities',
    'assignedEntitlements',
    'entitlements',
    'Assigned entitlements (current)',
    'authorization_assignments',
    'identity_id',
    'authorization_id',
    true,
  );
  bridge(
    'entitlements',
    'assignedIdentities',
    'identities',
    'Assigned identities (current)',
    'authorization_assignments',
    'authorization_id',
    'identity_id',
    true,
  );
  bridge(
    'accounts',
    'entitlements',
    'entitlements',
    'Observed entitlements',
    'account_authorizations',
    'account_id',
    'authorization_id',
  );
  bridge(
    'entitlements',
    'accounts',
    'accounts',
    'Observed accounts',
    'account_authorizations',
    'authorization_id',
    'account_id',
  );
  bridge(
    'roles',
    'entitlements',
    'entitlements',
    'Direct entitlements',
    'role_authorizations',
    'role_id',
    'authorization_id',
  );
  bridge(
    'entitlements',
    'roles',
    'roles',
    'Roles granting entitlement',
    'role_authorizations',
    'authorization_id',
    'role_id',
  );
  bridge(
    'roles',
    'includedRoles',
    'roles',
    'Included roles',
    'role_inclusions',
    'role_id',
    'included_role_id',
  );
  const effective = (identity: string, role: string) =>
    `EXISTS (WITH RECURSIVE effective(id) AS (SELECT ra.role_id FROM role_assignments ra WHERE ra.tenant_id=${identity}.tenant_id AND ra.identity_id=${identity}.id AND ra.status='active' AND ra.valid_from<=now() AND (ra.valid_until IS NULL OR ra.valid_until>now()) UNION SELECT ri.included_role_id FROM role_inclusions ri JOIN effective e ON e.id=ri.role_id WHERE ri.tenant_id=${identity}.tenant_id) SELECT 1 FROM effective WHERE id=${role}.id)`;
  catalog.identities.relations.roles = {
    target: 'roles',
    label: 'Effective roles (current, including inherited)',
    many: true,
    link: effective,
  };
  catalog.roles.relations.identities = {
    target: 'identities',
    label: 'Effective members (current)',
    many: true,
    link: (p, c) => effective(c, p),
  };
  for (const field of catalog.requestItems.fields) {
    if (field.key === 'targetType')
      field.sql = (a) =>
        `CASE WHEN ${a}.target_role_id IS NOT NULL THEN 'role' ELSE 'authorization' END`;
    if (field.key === 'targetId')
      field.sql = (a) => `coalesce(${a}.target_role_id,${a}.target_authorization_id)::text`;
  }
  return catalog;
}

export function addAttributes(
  catalog: Catalog,
  definitions: {
    identity_type: string;
    key: string;
    display_name: string;
    data_type: string;
    multi_valued: boolean;
  }[],
) {
  for (const d of definitions) {
    if (!['string', 'number', 'boolean'].includes(d.data_type)) continue;
    const key = `attr_${Buffer.from(JSON.stringify([d.identity_type, d.key])).toString('hex')}`;
    catalog.identities.fields.push({
      key,
      label: `${d.display_name} (${d.identity_type})`,
      type: d.data_type as Field['type'],
      multi: d.multi_valued,
      sql: (a, b) => {
        const value = `${a}.attributes -> ${b(d.key)}::text`;
        const expected = d.multi_valued ? 'array' : d.data_type;
        const scalar = d.multi_valued
          ? value
          : `(${a}.attributes ->> ${b(d.key)}::text)${d.data_type === 'number' ? '::numeric' : d.data_type === 'boolean' ? '::boolean' : ''}`;
        return `(CASE WHEN ${a}.kind=${b(d.identity_type)} AND jsonb_typeof(${value})='${expected}' THEN ${scalar} END)`;
      },
    });
  }
}

export class QueryError extends Error {}

export const fail = (message: string): never => {
  throw new QueryError(message);
};

export const comparisons: Record<string, string> = {
  eq: '=',
  ne: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
};

export const operators = (f: Pick<Field, 'type' | 'multi'>): string[] =>
  f.multi
    ? ['has', 'empty', 'notEmpty', 'isNull', 'notNull']
    : [
        'eq',
        'ne',
        'in',
        'empty',
        'notEmpty',
        'isNull',
        'notNull',
        ...(f.type === 'string'
          ? ['contains', 'startsWith']
          : f.type === 'number' || f.type === 'date'
            ? ['gt', 'gte', 'lt', 'lte']
            : []),
      ];

export function compile(def: Definition, catalog: Catalog, tenant: string) {
  if (!def || def.version !== 1 || !Object.hasOwn(catalog, def.dataset))
    fail('Choose a supported dataset and report version');
  if (
    !Array.isArray(def.columns) ||
    def.columns.length > 30 ||
    !Array.isArray(def.groups) ||
    def.groups.length > 3 ||
    !Array.isArray(def.measures) ||
    def.measures.length > 10 ||
    !Array.isArray(def.order) ||
    def.order.length > 5
  )
    fail('Invalid columns, grouping, measures, or ordering');
  const params: unknown[] = [tenant];
  let aliases = 0,
    conditions = 0;
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const dataset = catalog[def.dataset];
  const field = (data: Dataset, key: string) =>
    data.fields.find((f) => f.key === key) ??
    fail(`Unknown field: ${key}. Update the report definition.`);
  const relation = (data: Dataset, key: string) =>
    Object.hasOwn(data.relations, key) ? data.relations[key] : fail(`Unknown relationship: ${key}`);
  const scalar = (f: Field, v: unknown) => {
    if (f.type === 'date') {
      if (
        typeof v !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(
          v,
        ) ||
        !Number.isFinite(Date.parse(v)) ||
        new Date(v.slice(0, 10)).toISOString().slice(0, 10) !== v.slice(0, 10)
      )
        fail(`Enter a valid ISO date for ${f.label}`);
    } else if (typeof v !== f.type || (typeof v === 'number' && !Number.isFinite(v)))
      fail(`Invalid ${f.type} value for ${f.label}`);
    if (typeof v === 'string' && v.length > 2000) fail('Filter value is too long');
  };
  const filter = (node: Filter, data: Dataset, a: string, depth = 0, hops = 0): string => {
    if (!node || typeof node !== 'object' || depth > 5 || hops > 3 || ++conditions > 100)
      fail('Filter is too complex (maximum depth 5, relationship depth 3, 50 conditions)');
    if (node.kind === 'all' || node.kind === 'any' || node.kind === 'not') {
      if (
        !Array.isArray(node.children) ||
        node.children.length > 50 ||
        (node.kind === 'not' && node.children.length !== 1)
      )
        fail('Invalid condition group');
      const parts = node.children.map((n) => filter(n, data, a, depth + 1, hops));
      if (node.kind === 'not') return `(NOT COALESCE(${parts[0]},false))`;
      return parts.length
        ? `(${parts.join(node.kind === 'all' ? ' AND ' : ' OR ')})`
        : node.kind === 'all'
          ? 'true'
          : 'false';
    }
    if (node.kind === 'relation') {
      const r = relation(data, node.relation),
        target = catalog[r.target],
        child = `r${++aliases}`;
      const predicate = `${child}.tenant_id=${a}.tenant_id AND ${r.link(a, child)} AND ${filter(node.filter, target, child, depth + 1, hops + 1)}`;
      if (node.mode === 'any' || node.mode === 'none')
        return `${node.mode === 'none' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM ${target.table} ${child} WHERE ${predicate})`;
      if (
        node.mode !== 'count' ||
        !Object.hasOwn(comparisons, node.op ?? '') ||
        !Number.isSafeInteger(node.value) ||
        node.value! < 0
      )
        fail('Invalid relationship count');
      return `(SELECT count(*) FROM ${target.table} ${child} WHERE ${predicate}) ${comparisons[node.op!]} ${bind(node.value)}`;
    }
    if (node.kind !== 'condition') return fail('Unknown filter kind');
    const f = field(data, node.field),
      value = f.sql(a, bind);
    if (!operators(f).includes(node.op)) fail(`Unsupported operator for ${f.label}`);
    if (node.op === 'isNull' || node.op === 'notNull')
      return `${value} IS ${node.op === 'notNull' ? 'NOT ' : ''}NULL`;
    if (node.op === 'empty' || node.op === 'notEmpty') {
      const empty = `(${value} IS NULL${f.multi ? ` OR ${value}='[]'::jsonb` : f.type === 'string' ? ` OR ${value}=''` : ''})`;
      return node.op === 'empty' ? empty : `NOT ${empty}`;
    }
    if (node.op === 'in') {
      if (!Array.isArray(node.value) || node.value.length < 1 || node.value.length > 100)
        fail('Choose between 1 and 100 values');
      (node.value as unknown[]).forEach((v) => scalar(f, v));
      return `${value} IN (${(node.value as unknown[]).map(bind).join(',')})`;
    }
    scalar(f, node.value);
    if (node.op === 'has') return `${value} @> ${bind(JSON.stringify([node.value]))}::jsonb`;
    if (node.op === 'contains' || node.op === 'startsWith')
      return `${value} ILIKE ${bind((node.op === 'contains' ? '%' : '') + String(node.value).replace(/[\\%_]/g, '\\$&') + '%')}`;
    return `${value} ${comparisons[node.op]} ${bind(node.value)}`;
  };
  let detailData: Dataset | undefined,
    detailAlias = '',
    joins = '',
    detailMany = false;
  const detailAliases: string[] = [];
  if (def.detail) {
    if (typeof def.detail.path !== 'string') fail('Choose a detail relationship');
    const path = def.detail.path.split('.');
    if (path.length > 3 || !path.length) fail('Detail path is too deep');
    let data = dataset,
      parent = 'root';
    path.forEach((key, i) => {
      const r = relation(data, key);
      if (r.many && detailMany) fail('Only one collection may be expanded in a detail path');
      detailMany ||= r.many;
      const a = `d${i}`;
      detailAliases.push(a);
      data = catalog[r.target];
      joins += ` LEFT JOIN ${data.table} ${a} ON ${a}.tenant_id=${parent}.tenant_id AND ${r.link(parent, a)}`;
      if (i === path.length - 1) joins += ` AND ${filter(def.detail!.filter, data, a)}`;
      parent = a;
    });
    detailData = data;
    detailAlias = parent;
  }
  const resolve = (key: string): { sql: string; field: Field } => {
    if (typeof key !== 'string') return fail('Invalid column');
    let data = dataset,
      a = 'root',
      parts = key.split('.');
    if (parts[0] === 'detail') {
      if (!detailData) fail('Select a detail relationship first');
      data = detailData!;
      a = detailAlias;
      parts.shift();
    }
    if (parts.length === 2 && parts[1] === 'count') {
      const r = relation(data, parts[0]),
        child = `c${++aliases}`;
      return {
        sql: `(SELECT count(*) FROM ${catalog[r.target].table} ${child} WHERE ${child}.tenant_id=${a}.tenant_id AND ${r.link(a, child)})`,
        field: { key, label: `${r.label} count`, type: 'number', sql: () => '' },
      };
    }
    if (parts.length !== 1) fail('Choose a scalar field or relationship count');
    const f = field(data, parts[0]);
    return { sql: f.sql(a, bind), field: f };
  };
  const predicate = filter(def.filter, dataset, 'root');
  // Count actual leaves separately, including detail predicates.
  const leaves = (n: Filter): number =>
    'children' in n
      ? n.children.reduce((sum, c) => sum + leaves(c), 0)
      : n.kind === 'relation'
        ? 1 + leaves(n.filter)
        : 1;
  if (leaves(def.filter) + (def.detail ? leaves(def.detail.filter) : 0) > 50)
    fail('Maximum 50 conditions');
  const summary = def.groups.length > 0 || def.measures.length > 0;
  const columns: { key: string; label: string; type: string; multi?: boolean }[] = [];
  const selections: string[] = [],
    groupSql: string[] = [];
  const add = (key: string, sql: string, label: string, type: string, multi?: boolean) => {
    if (columns.some((c) => c.key === key)) fail('Duplicate output column');
    selections.push(`${sql} AS "v${columns.length}"`);
    columns.push({ key, label, type, multi });
  };
  // Validate inactive table columns too, so a saved summary cannot hide stale references.
  for (const key of def.columns) {
    const length = params.length;
    resolve(key);
    params.length = length;
  }
  if (summary) {
    for (const key of def.groups) {
      const r = resolve(key);
      if (r.field.multi) fail('Cannot group a multivalued field');
      groupSql.push(r.sql);
      add(key, r.sql, r.field.label, r.field.type);
    }
    if (!def.measures.length) fail('Choose at least one summary measure');
    for (const [i, m] of def.measures.entries()) {
      if (!m || !['count', 'distinct', 'sum', 'avg', 'min', 'max'].includes(m.op))
        fail('Invalid measure');
      let sql: string, label: string;
      if (m.op === 'count') {
        sql = 'count(*)';
        label = 'Row count';
      } else if (m.op === 'distinct') {
        sql = 'count(DISTINCT root.id)';
        label = `Distinct ${dataset.label.toLowerCase()}`;
      } else {
        const r = resolve(m.field!);
        if (r.field.type !== 'number' || r.field.multi)
          fail('Measures require a scalar numeric field');
        sql = `${m.op}(${r.sql})`;
        label = `${m.op} ${r.field.label}`;
      }
      add(`measure${i}`, sql, label, 'number');
    }
  } else {
    if (!def.columns.length) fail('Choose at least one column');
    for (const key of def.columns) {
      const r = resolve(key);
      add(key, r.sql, r.field.label, r.field.type, r.field.multi);
    }
  }
  const orders = def.order.map((o) => {
    const index = columns.findIndex((c) => c.key === o.field);
    if (index < 0 || !['ASC', 'DESC'].includes(o.direction))
      fail('Sort by a selected output column');
    return `"v${index}" ${o.direction} NULLS LAST`;
  });
  if (summary) {
    for (let i = 0; i < def.groups.length; i++) orders.push(`"v${i}" ASC NULLS LAST`);
  } else orders.push('root.id ASC', ...detailAliases.map((a) => `${a}.id ASC NULLS LAST`));
  const from = `FROM ${dataset.table} root${joins} WHERE root.tenant_id=$1 AND ${predicate}`;
  const grouped = groupSql.length ? ` GROUP BY ${groupSql.join(',')}` : '';
  const sql = `SELECT ${selections.join(',')}${summary ? '' : `, root.id AS "_id"${detailAlias ? `, ${detailAlias}.id AS "_detailId"` : ''}`} ${from}${grouped}`;
  return {
    sql,
    countSql: summary ? sql : `SELECT root.id ${from}`,
    order: orders.length ? ` ORDER BY ${orders.join(',')}` : '',
    params,
    columns,
    summary,
    unit: summary
      ? 'One row per summary group'
      : def.detail
        ? `One row per ${def.dataset}/${def.detail.path}`
        : `One row per ${def.dataset} record`,
  };
}

// A small bounded grammar, deliberately independent of SQL and JavaScript.
export function parseExpression(source: string): Filter {
  if (typeof source !== 'string' || source.length > 20000) fail('Expression is too long');
  const tokens: { value: string; offset: number }[] = [];
  const re =
    /\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|>=|<=|!=|=|>|<|[A-Za-z_][A-Za-z_0-9]*|[().,\[\]])/gy;
  let position = 0;
  while (position < source.length) {
    if (!source.slice(position).trim()) break;
    re.lastIndex = position;
    const m = re.exec(source);
    if (!m) fail(`Unexpected character at position ${position + 1}`);
    tokens.push({ value: m![1], offset: position });
    position = re.lastIndex;
  }
  if (tokens.length > 2000) fail('Expression is too complex');
  let index = 0,
    depth = 0;
  const peek = () => tokens[index]?.value;
  const take = () => tokens[index++]?.value ?? fail('Unexpected end of expression');
  const expect = (v: string) => {
    if (take() !== v)
      fail(`Expected ${v} near position ${tokens[index - 1]?.offset ?? source.length}`);
  };
  const literal = (): unknown => {
    const token = take();
    if (token.startsWith('"')) {
      try {
        return JSON.parse(token);
      } catch {
        return fail('Invalid quoted string');
      }
    }
    if (token === 'true' || token === 'false') return token === 'true';
    if (/^-?\d/.test(token)) return Number(token);
    return fail('Use double quotes around text values');
  };
  const op = () => {
    const token = take();
    return (
      (
        {
          '=': 'eq',
          '!=': 'ne',
          '>': 'gt',
          '>=': 'gte',
          '<': 'lt',
          '<=': 'lte',
          contains: 'contains',
          startsWith: 'startsWith',
          in: 'in',
          has: 'has',
          empty: 'empty',
          notEmpty: 'notEmpty',
          isNull: 'isNull',
          notNull: 'notNull',
        } as Record<string, string>
      )[token] ?? fail(`Unknown operator ${token}`)
    );
  };
  const atom = (): Filter => {
    if (++depth > 12) fail('Expression nesting is too deep');
    let result: Filter;
    if (peek() === 'NOT') {
      take();
      result = { kind: 'not', children: [atom()] };
    } else if (peek() === '(') {
      take();
      result = expression();
      expect(')');
    } else if (peek() === 'true' || peek() === 'false') {
      result = { kind: take() === 'true' ? 'all' : 'any', children: [] };
    } else {
      const name = take();
      if (peek() === '.') {
        take();
        const mode = take();
        if (!['any', 'none', 'count'].includes(mode))
          fail('Use relationship.any(...), .none(...), or .count(...)');
        expect('(');
        const child = peek() === ')' ? emptyFilter() : expression();
        expect(')');
        result = { kind: 'relation', relation: name, mode: mode as 'any', filter: child };
        if (mode === 'count') {
          result.op = op();
          result.value = literal() as number;
        }
      } else {
        const operation = op();
        let value: unknown;
        if (operation === 'in') {
          expect('[');
          const items = [literal()];
          while (peek() === ',') {
            take();
            items.push(literal());
          }
          expect(']');
          value = items;
        } else if (!['empty', 'notEmpty', 'isNull', 'notNull'].includes(operation))
          value = literal();
        result = {
          kind: 'condition',
          field: name,
          op: operation,
          ...(value === undefined ? {} : { value }),
        };
      }
    }
    depth--;
    return result;
  };
  const and = (): Filter => {
    const children = [atom()];
    while (peek() === 'AND') {
      take();
      children.push(atom());
    }
    return children.length === 1 ? children[0] : { kind: 'all', children };
  };
  const expression = (): Filter => {
    const children = [and()];
    while (peek() === 'OR') {
      take();
      children.push(and());
    }
    return children.length === 1 ? children[0] : { kind: 'any', children };
  };
  if (!tokens.length) return emptyFilter();
  const result = expression();
  if (index !== tokens.length) fail(`Unexpected token ${peek()}`);
  return result;
}

export function printExpression(node: Filter): string {
  const symbols: Record<string, string> = {
    eq: '=',
    ne: '!=',
    gt: '>',
    gte: '>=',
    lt: '<',
    lte: '<=',
  };
  if ('children' in node) {
    if (node.kind === 'not') return `NOT (${printExpression(node.children[0])})`;
    return node.children.length
      ? `(${node.children.map(printExpression).join(node.kind === 'all' ? ' AND ' : ' OR ')})`
      : node.kind === 'all'
        ? 'true'
        : 'false';
  }
  if (node.kind === 'relation')
    return `${node.relation}.${node.mode}(${printExpression(node.filter)})${node.mode === 'count' ? ` ${symbols[node.op!]} ${node.value}` : ''}`;
  return `${node.field} ${symbols[node.op] ?? node.op}${['empty', 'notEmpty', 'isNull', 'notNull'].includes(node.op) ? '' : ` ${JSON.stringify(node.value)}`}`;
}

export function csvCell(value: unknown): string {
  let text =
    value == null
      ? ''
      : value instanceof Date
        ? value.toISOString()
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
  if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
