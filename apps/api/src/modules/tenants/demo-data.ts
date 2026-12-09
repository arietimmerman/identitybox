import { EntityManager } from 'typeorm';
import { emptyPolicyConfiguration } from '../../contracts/provisioning-policies';
import { TenantContext } from '../../platform/database/tenant-context';
import { TransformService } from '../../platform/transforms/service';
import { AccessRequestConfiguration } from '../access-requests/access-request-configuration.service';
import { AccessApproval, AccessNotification } from '../access-requests/access-request.entities';
import { AccessRequests } from '../access-requests/access-requests.service';
import { Application } from '../applications/application.entity';
import { AuthoritativeSources } from '../applications/authoritative-source.service';
import { AttributeMapping } from '../applications/connectors/config';
import type { CsvConfig } from '../applications/connectors/definitions/csv/configuration';
import { csvSnapshot } from '../applications/connectors/definitions/csv/inventory';
import { inventoryBatches } from '../applications/connectors/inventory-batches';
import { Correlations } from '../applications/correlation.service';
import { Authorization } from '../applications/entitlement.entities';
import { publishInventory } from '../applications/inventory-persistence';
import { InventoryStage } from '../applications/inventory-stage';
import {
  IdentityAttributeDefinition,
  IdentityAttributeMapping,
} from '../identities/identity-configuration.entities';
import { Identity } from '../identities/identity.entity';
import { Provisioning } from '../provisioning/provisioning.service';
import { RoleBody } from '../roles/roles.dto';
import { Roles } from '../roles/roles.service';
import { SegregationOfDuties } from '../segregation-of-duties/segregation-of-duties.service';
import { populateDemoDashboard } from './demo-dashboard';
import { populateDemoGovernance } from './demo-governance';

export const DEMO_IDENTITY_COUNT = 200;

export const demoAttributes = [
  ['employeeId', 'Employee ID'],
  ['firstName', 'First name'],
  ['lastName', 'Last name'],
  ['department', 'Department'],
  ['jobTitle', 'Job title'],
  ['location', 'Location'],
  ['costCenter', 'Cost center'],
  ['startDate', 'Start date'],
  ['employmentType', 'Employment type'],
  ['fte', 'FTE'],
] as const;

export const firstNames = [
  'Alex',
  'Sam',
  'Jordan',
  'Taylor',
  'Morgan',
  'Robin',
  'Jamie',
  'Casey',
  'Avery',
  'Riley',
  'Noor',
  'Milan',
  'Sasha',
  'Charlie',
  'Drew',
  'Quinn',
  'Harper',
  'Eden',
  'Rowan',
  'Skyler',
];

export const lastNames = [
  'Bakker',
  'Smith',
  'Garcia',
  'Chen',
  'Patel',
  'Jones',
  'Wilson',
  'Ahmed',
  'Martin',
  'Lee',
  'Brown',
  'Davis',
  'Lopez',
  'Clark',
  'Lewis',
  'Walker',
  'Hall',
  'Young',
  'King',
  'Wright',
  'Scott',
  'Green',
  'Adams',
  'Baker',
  'Nelson',
  'Hill',
  'Campbell',
  'Mitchell',
  'Roberts',
  'Carter',
  'Phillips',
  'Evans',
  'Turner',
  'Torres',
  'Parker',
  'Collins',
  'Edwards',
  'Stewart',
  'Morris',
  'Rogers',
  'Reed',
  'Cook',
  'Morgan',
  'Bell',
  'Murphy',
  'Bailey',
  'Rivera',
  'Cooper',
  'Richardson',
  'Cox',
];

export const departments = [
  'Engineering',
  'Finance',
  'People',
  'Sales',
  'Operations',
  'Marketing',
  'Support',
  'Legal',
];

/** HR mappings use imported account fields; target mappings use identity fields. */
export const demoSourceMappings: AttributeMapping[] = demoAttributes.map(([key]) => ({
  target: key,
  sourcePath: [key],
  missing: 'error',
  transforms: key === 'fte' ? [{ op: 'number' }] : [],
}));
export const demoTargetMappings: AttributeMapping[] = [
  ...['username', 'displayName', 'email'].map(
    (key): AttributeMapping => ({
      target: key,
      sourcePath: ['identity', key === 'username' ? 'email' : key],
      missing: 'error',
      transforms:
        key === 'username' || key === 'email'
          ? [{ op: 'trim' }, { op: 'lowercase' }]
          : [{ op: 'trim' }],
    }),
  ),
  ...demoAttributes.map(
    ([key]): AttributeMapping => ({
      target: key,
      sourcePath: ['identity', 'attributes', key],
      missing: 'skip',
      transforms: [],
    }),
  ),
];
export const demoTargetPolicy = {
  defaultAccountType: 'user',
  lifecyclePolicies: [],
  accountPolicies: [
    {
      accountType: 'user',
      enabled: true,
      mappings: { create: demoTargetMappings },
      requiredAttributes: { create: ['username', 'email'] },
    },
  ],
  attributeSyncPolicies: [
    {
      accountType: 'user',
      identityType: 'human',
      mappings: demoTargetMappings.map((rule) => ({ ...rule, enabled: true })),
      requiredAttributes: ['username', 'email'],
    },
  ],
};

export const demoConnector: CsvConfig = {
  delimiter: ',',
  idColumn: 'id',
  usernameColumn: 'username',
  statusColumn: 'active',
  activeValue: 'true',
  groupsColumn: 'groups',
  groupSeparator: '|',
};

export type DemoRole = RoleBody & { application: string; group: string };

export const demoRoleDefinitions: DemoRole[] = [
  {
    name: 'Project Atlas contributor',
    kind: 'technical',
    application: 'Engineering Hub',
    group: 'Project Atlas',
    description: 'Contribute to Project Atlas through Engineering Hub.',
  },
  {
    name: 'Finance reporting',
    application: 'People HR',
    group: 'Finance',
    description: 'Access the Finance group for reporting and review work.',
  },
  {
    name: 'Workspace administrator',
    kind: 'technical',
    application: 'Workspace',
    group: 'Members',
    description: 'Workspace membership for the administration team.',
  },
  {
    name: 'Engineering developer',
    kind: 'technical',
    application: 'Engineering Hub',
    group: 'Developers',
    description: 'Developer access approved for project work.',
  },
  {
    name: 'Collaboration coordinator',
    application: 'Workspace',
    group: 'Collaboration',
    description: 'Coordinate cross-team collaboration in Workspace.',
  },
  {
    name: 'People operations reviewer',
    application: 'People HR',
    group: 'People',
    description: 'People team access for operational reviews.',
  },
  {
    name: 'Legal reviewer',
    application: 'People HR',
    group: 'Legal',
    description: 'Legal team access for contract reviews.',
  },
  {
    name: 'Support liaison',
    application: 'People HR',
    group: 'Support',
    description: 'Support team access for customer escalations.',
  },
  ...departments.map((department) => ({
    name: `${department} team`,
    application: 'People HR',
    group: department,
    description: `Automatically assigned to identities in the ${department} department.`,
    assignmentRule: {
      type: 'filter' as const,
      filter: {
        kind: 'condition' as const,
        field: `attr_${Buffer.from(JSON.stringify(['human', 'department'])).toString('hex')}`,
        op: 'eq',
        value: department,
      },
    },
  })),
  ...['Amsterdam', 'London', 'Berlin', 'New York'].map((location) => ({
    name: `${location} collaboration`,
    application: 'Workspace',
    group: 'Collaboration',
    description: `Workspace collaboration for identities based in ${location}.`,
    assignmentRule: {
      type: 'filter' as const,
      filter: {
        kind: 'condition' as const,
        field: `attr_${Buffer.from(JSON.stringify(['human', 'location'])).toString('hex')}`,
        op: 'eq',
        value: location,
      },
    },
  })),
];

/** Deterministic fictional CSV snapshots also used by integration tests. */
export function demoCsv(application: number, asOf = new Date()) {
  const columns = [
    'id',
    'username',
    'displayName',
    'email',
    'active',
    'groups',
    ...demoAttributes.map(([key]) => key),
  ];
  const rows: string[][] = [columns];
  for (let i = 0; i < DEMO_IDENTITY_COUNT; i++) {
    if (application > i % 3) continue;
    const employeeId = `EMP${String(i + 1).padStart(5, '0')}`;
    const firstName = firstNames[i % firstNames.length],
      lastName = lastNames[Math.floor(i / firstNames.length)];
    const email = `employee${String(i + 1).padStart(4, '0')}@demo.example.test`;
    const department = departments[i % departments.length];
    const groups =
      application === 0
        ? `Employees|${department}`
        : application === 1
          ? 'Members|Collaboration'
          : 'Developers|Project Atlas';
    // The newest twelve employees joined over the past month.
    const seniority = DEMO_IDENTITY_COUNT - 1 - i;
    const daysEmployed = seniority < 12 ? seniority * 2 : seniority * 10;
    const startDate = new Date(asOf);
    startDate.setUTCDate(startDate.getUTCDate() - daysEmployed);
    rows.push([
      application === 0 ? employeeId : `${application}-${employeeId}`,
      email,
      `${firstName} ${lastName}`,
      email,
      'true',
      groups,
      employeeId,
      firstName,
      lastName,
      department,
      i === 0
        ? 'Chief Executive Officer'
        : `${department} ${i < 9 ? 'Director' : i < 73 ? 'Manager' : 'Specialist'}`,
      ['Amsterdam', 'London', 'Berlin', 'New York'][i % 4],
      `CC${100 + (i % 8)}`,
      startDate.toISOString().slice(0, 10),
      i % 5 === 0 ? 'Contractor' : 'Employee',
      i % 4 === 0 ? '0.8' : '1',
    ]);
  }
  const externalAccounts =
    application === 1
      ? [
          ['atlas-guest', 'Atlas project guest', 'true', 'External collaborators'],
          ['training-room', 'Training room', 'true', 'Members'],
          ['former-partner', 'Former delivery partner', 'false', 'External collaborators'],
        ]
      : application === 2
        ? [
            ['build-agent', 'Build automation', 'true', 'Build operators'],
            ['release-bot', 'Release automation', 'true', 'Release publishers'],
            ['legacy-runner', 'Retired test runner', 'false', 'Build operators'],
          ]
        : [];
  for (const [id, displayName, active, groups] of externalAccounts) {
    const email = `${id}@demo.example.test`;
    rows.push([id, email, displayName, email, active, groups, ...demoAttributes.map(() => '')]);
  }
  return rows
    .map((row) => row.map((value) => '"' + value.replaceAll('"', '""') + '"').join(','))
    .join('\n');
}

/** Called inside tenant creation's transaction; any failure rolls everything back. */
export async function populateDemo(manager: EntityManager, tenantId: string) {
  const [{ actor, as_of }] = await manager.query(
    "SELECT current_setting('app.actor', true) AS actor, now() AS as_of",
  );
  const transforms = new TransformService(),
    authoritative = new AuthoritativeSources(),
    correlations = new Correlations(transforms);
  const demoContext = new TenantContext(manager.connection);
  const provisioning = new Provisioning(demoContext, transforms, manager.connection);

  await manager.insert(
    IdentityAttributeDefinition,
    demoAttributes.map(([key, displayName]) => ({
      tenantId,
      identityType: 'human',
      key,
      displayName,
      dataType: key === 'fte' ? ('number' as const) : ('string' as const),
      required: key === 'employeeId',
      multiValued: false,
    })),
  );
  const names = ['People HR', 'Workspace', 'Engineering Hub'];
  const results = [];
  for (let index = 0; index < names.length; index++) {
    const app = await manager.save(
      Application,
      manager.create(Application, {
        tenantId,
        name: names[index],
        description:
          index === 0
            ? 'Authoritative HR source for demo employees and identity attributes.'
            : 'Demo application correlated to HR identities by employee ID.',
        status: 'active',
        connectorType: 'csv',
        connectorConfig: demoConnector,
        provisioningPolicy: index === 0 ? emptyPolicyConfiguration() : demoTargetPolicy,
        missingAccountAction: 'keep',
        authoritativeSource:
          index === 0
            ? { identityType: 'human', displayNamePath: ['displayName'], emailPath: ['email'] }
            : null,
        correlationConfig: {
          mode: 'attribute',
          accountPath: ['attributes', 'employeeId'],
          identityPath: ['attributes', 'employeeId'],
          ignoreCase: true,
        },
      }),
    );
    const mapping =
      index === 0
        ? await manager.save(
            IdentityAttributeMapping,
            manager.create(IdentityAttributeMapping, {
              tenantId,
              identityType: 'human',
              applicationId: app.id,
              rules: demoSourceMappings,
            }),
          )
        : null;
    const snapshot = csvSnapshot(demoCsv(index, as_of), demoConnector);
    const prepared = await authoritative.prepare(tenantId, actor, app, snapshot.accounts, mapping);
    const [run] = await manager.query(
      'INSERT INTO aggregation_runs(tenant_id,application_id,application_version) VALUES($1,$2,$3) RETURNING id',
      [tenantId, app.id, app.version],
    );
    const stage = new InventoryStage(tenantId, run.id, (work) => work(manager));
    for (const batch of inventoryBatches(snapshot)) await stage.write(batch);
    await publishInventory(manager, tenantId, app.id, app, run.id);
    await authoritative.apply(manager, tenantId, app, prepared);
    const keys = await correlations.keys(tenantId, actor, app.correlationConfig, snapshot.accounts);
    await correlations.apply(manager, tenantId, app.id, app.correlationConfig, keys);
    await manager.query(
      `UPDATE aggregation_runs SET status='succeeded',account_count=$2,authorization_count=$3,membership_count=$4,finished_at=now() WHERE id=$1`,
      [
        run.id,
        snapshot.accounts.length,
        snapshot.authorizations.length,
        snapshot.memberships.length,
      ],
    );
    await manager.query(
      `INSERT INTO aggregation_tasks(tenant_id,application_id,actor,status,run_id,finished_at) VALUES($1,$2,$3,'succeeded',$4,now())`,
      [tenantId, app.id, actor, run.id],
    );
    await manager.query('DELETE FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2', [
      tenantId,
      run.id,
    ]);
    results.push({ id: app.id, name: app.name, accounts: snapshot.accounts.length });
  }
  await populateDemoOrganization(manager, tenantId);
  const requests = await populateDemoRequests(manager, tenantId, provisioning);
  const governance = await populateDemoGovernance(manager, tenantId);
  await populateDemoDashboard(manager, tenantId);
  return {
    ...requests,
    ...governance,
    attributes: demoAttributes.length,
    accounts: results.reduce((sum, app) => sum + app.accounts, 0),
    applications: results,
  };
}

/** Real mutations give the history browser meaningful before/after examples at seed time. */
async function populateDemoOrganization(manager: EntityManager, tenantId: string) {
  // Select the imported employees explicitly; the platform administrator is a separate identity.
  const people = (
    await manager.find(Identity, {
      where: { tenantId },
      order: { email: 'ASC' },
    })
  ).filter((identity) => String(identity.attributes.employeeId ?? '').startsWith('EMP'));
  for (let index = 1; index < people.length; index++) {
    const parent = index < 9 ? 0 : index < 73 ? 1 + ((index - 9) % 8) : 9 + ((index - 73) % 64);
    await manager.update(
      Identity,
      { tenantId, id: people[index].id },
      { managerId: people[parent].id },
    );
  }
  for (const person of people.slice(73, 105)) {
    const original = person.attributes;
    await manager.update(
      Identity,
      { tenantId, id: person.id },
      {
        attributes: {
          ...original,
          department: 'Operations',
          jobTitle: 'Operations Specialist',
          location: 'London',
        },
      },
    );
    await manager.query('UPDATE identities SET attributes=$3::jsonb WHERE tenant_id=$1 AND id=$2', [
      tenantId,
      person.id,
      JSON.stringify(original),
    ]);
  }
  for (const person of people.slice(105, 121)) {
    await manager.update(Identity, { tenantId, id: person.id }, { status: 'inactive' });
    await manager.update(Identity, { tenantId, id: person.id }, { status: 'active' });
  }
}

/** Reuse the tenant-creation transaction for the real request and decision flows. */
export async function populateDemoRequests(
  manager: EntityManager,
  tenantId: string,
  provisioning: Provisioning,
) {
  class DemoRequestContext extends TenantContext {
    override run<T>(
      _tenant: string,
      _request: string,
      work: (m: EntityManager) => Promise<T>,
      _actor?: string,
    ): Promise<T> {
      return work(manager);
    }
  }
  const context = new DemoRequestContext(manager.connection);
  const service = new AccessRequests(
    context,
    provisioning,
    new SegregationOfDuties(context, {} as any),
  );
  const configuration = new AccessRequestConfiguration(context);
  const roleService = new Roles(context, new TransformService(), provisioning);
  const [owner] = await manager.query(
    'SELECT id, email FROM users WHERE tenant_id=$1 AND platform_is_admin(tenant_id,id) ORDER BY created_at,id LIMIT 1',
    [tenantId],
  );
  const employees = await manager.find(Identity, { where: { tenantId }, order: { email: 'ASC' } });
  const approver =
    employees.find((i) => i.email?.toLowerCase() === owner.email.trim().toLowerCase()) ??
    (await manager.save(
      Identity,
      manager.create(Identity, {
        tenantId,
        displayName: 'Demo Administrator',
        email: owner.email,
        attributes: { employeeId: 'DEMO-ADMIN' },
      }),
    ));
  const candidates = employees.filter((i) => i.id !== approver.id);
  const requester = candidates[0];
  // Authoritative onboarding already created this employee's self-service account and grants.
  const [requesterUser] = await manager.query(
    'SELECT id FROM users WHERE tenant_id=$1 AND identity_id=$2',
    [tenantId, requester.id],
  );
  await configuration.policySave(tenantId, owner.id, {
    allowSelf: true,
    delegation: [{ type: 'manager', depth: 'hierarchy' }],
  });
  const workflow = await configuration.workflowSave(tenantId, owner.id, {
    name: 'Demo access approval',
    steps: [
      {
        type: 'approval',
        mode: 'serial',
        approvers: [{ type: 'identity', identityId: approver.id }],
      },
      {
        type: 'notification',
        recipients: [{ type: 'requester' }, { type: 'subject' }],
        title: 'Demo access approved',
      },
    ],
  });
  const roles = [];
  for (const { application, group, ...definition } of demoRoleDefinitions) {
    const app = await manager.findOneByOrFail(Application, { tenantId, name: application });
    const authorization = await manager.findOneByOrFail(Authorization, {
      tenantId,
      applicationId: app.id,
      externalId: group,
    });
    roles.push(
      await roleService.save(tenantId, owner.id, {
        ...definition,
        ownerIdentityId: approver.id,
        authorizationIds: [authorization.id],
      }),
    );
  }
  const requestableRoles = roles.filter((role) => !role.assignmentRule);
  await configuration.bindingsSave(tenantId, owner.id, {
    bindings: requestableRoles.map((role) => ({
      targetType: 'role',
      targetId: role.id,
      workflowId: workflow.id,
    })),
  });
  for (let index = 0; index < 96; index++) {
    const subject = candidates[index + 1];
    const request = await service.submit(tenantId, requesterUser.id, {
      identityIds: [subject.id],
      targets: [
        { targetType: 'role', targetId: requestableRoles[index % requestableRoles.length].id },
      ],
      comment: [
        'Access needed for the Project Atlas launch.',
        'Preparing the quarterly reporting review.',
        'Covering team operations during leave.',
      ][index % 3],
    });
    if (index >= 80) await service.cancel(tenantId, requesterUser.id, request.id);
    else if (index >= 32) {
      const approval = await manager.findOneByOrFail(AccessApproval, {
        tenantId,
        itemId: request.items[0].id,
        status: 'pending',
      });
      await service.decide(tenantId, owner.id, approval.id, {
        decision: index < 64 ? 'approve' : 'reject',
        comment:
          index < 64
            ? 'Approved for the planned project work.'
            : 'Please request the standard contributor role instead.',
      });
    }
  }
  // Evaluate declarative demo rules now so the initial dashboard has real desired access.
  for (const role of roles.filter((entry) => entry.assignmentRule))
    await roleService.reconcile(manager, tenantId, role, 'demo:role-rule', false);
  // Seeded history is visible in-app without sending demo messages by email.
  await manager.update(
    AccessNotification,
    { tenantId, emailStatus: 'pending' },
    { emailStatus: 'failed' },
  );
  return {
    identities: await manager.countBy(Identity, { tenantId }),
    roles: roles.length,
    automaticRoles: roles.length - requestableRoles.length,
    accessRequests: 96,
    pendingApprovals: 32,
  };
}
