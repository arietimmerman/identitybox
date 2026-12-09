import { validate } from 'class-validator';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { emptyPolicyConfiguration } from '../../src/contracts/provisioning-policies';
import {
  CampaignBody,
  CertificationDecisionBody,
} from '../../src/modules/certifications/certifications.dto';
import { certificationCsvCell } from '../../src/modules/certifications/certifications.policy';
import { Certifications } from '../../src/modules/certifications/certifications.service';
import { queueAccessFulfillment } from '../../src/modules/provisioning/access-fulfillment';

test('certification CSV preserves evidence and neutralizes spreadsheet formulas', () => {
  assert.equal(certificationCsvCell('=HYPERLINK("bad")'), '"\'=HYPERLINK(""bad"")"');
  assert.equal(certificationCsvCell('\t+123'), '"\'\t+123"');
  assert.equal(certificationCsvCell('Smith, "Jane"\nReviewer'), '"Smith, ""Jane""\nReviewer"');
  assert.equal(certificationCsvCell(null), '""');
  assert.equal(certificationCsvCell({ source: 'manual' }), '"{""source"":""manual""}"');
});
test('campaign and decision DTOs reject malformed scopes, dates and revisions', async () => {
  const campaign = Object.assign(new CampaignBody(), {
    name: 'Review',
    applicationId: 'not-uuid',
    identityType: 'human',
    reviewerMode: 'self',
    dueAt: 'tomorrow',
  });
  assert.deepEqual((await validate(campaign)).map((e) => e.property).sort(), [
    'applicationId',
    'dueAt',
    'reviewerMode',
  ]);
  const decision = Object.assign(new CertificationDecisionBody(), {
    decision: 'approve',
    version: 0,
  });
  assert.deepEqual((await validate(decision)).map((e) => e.property).sort(), [
    'decision',
    'version',
  ]);
});
function fixture(
  overrides: Record<string, unknown> = {},
  identityIds = ['reviewer'],
  member = false,
  admin = true,
) {
  const item = {
    id: 'item',
    campaign_id: 'campaign',
    identity_id: 'subject',
    assignment_id: 'assignment',
    target_type: 'role',
    target_id: 'role',
    reviewer_identity_id: 'reviewer',
    decision: null,
    version: 4,
    snapshot: { assignmentVersion: 2, entitlements: [{ id: 'entitlement' }] },
    ...overrides,
  };
  const writes: string[] = [];
  const manager = {
    query: async (sql: string) => {
      if (sql.startsWith('SELECT * FROM certification_campaigns'))
        return [{ id: 'campaign', name: 'Review', due_at: '2030-01-01', status: 'active' }];
      if (sql.startsWith('SELECT *,CASE') && sql.includes('FROM certification_items'))
        return [item];
      if (sql.startsWith('SELECT platform_is_admin')) return [{ is_admin: admin }];
      if (sql.startsWith('SELECT i.id FROM identities')) return identityIds.map((id) => ({ id }));
      if (sql.startsWith('SELECT r.id FROM workgroup_members'))
        return member ? [{ id: identityIds[0] }] : [];
      if (sql.startsWith('SELECT id,name FROM workgroups'))
        return [{ id: 'new-group', name: 'New reviewers' }];
      if (sql.startsWith('SELECT r.id,r.display_name'))
        return [{ id: 'replacement', name: 'Replacement', total: 1 }];
      if (sql.startsWith('INSERT INTO access_notifications')) return [];
      if (sql.includes('pg_advisory_xact_lock')) return [];
      if (sql.startsWith('SELECT * FROM role_assignments'))
        return [
          {
            id: 'assignment',
            identity_id: 'subject',
            role_id: 'role',
            version: 2,
            status: 'active',
            source: 'manual',
          },
        ];
      if (sql.startsWith('WITH RECURSIVE')) return [{ id: 'entitlement' }];
      if (sql.startsWith('UPDATE')) {
        writes.push(sql);
        return [];
      }
      throw new Error('Unexpected query: ' + sql);
    },
  };
  return {
    service: new Certifications(
      { run: async (_t: string, _r: string, work: Function) => work(manager) } as any,
      {} as any,
    ),
    writes,
  };
}
test('administrator status does not bypass the independent assigned reviewer requirement', async () => {
  const { service, writes } = fixture({}, ['outsider']);
  await assert.rejects(
    service.decide('tenant', 'admin', 'campaign', 'item', { decision: 'keep', version: 4 }),
    /assigned independent reviewer/,
  );
  assert.equal(writes.length, 0);
  const self = fixture({ reviewer_identity_id: 'subject' }, ['subject']);
  await assert.rejects(
    self.service.decide('tenant', 'admin', 'campaign', 'item', { decision: 'keep', version: 4 }),
    /assigned independent reviewer/,
  );
  const ambiguous = fixture({}, ['reviewer', 'duplicate']);
  await assert.rejects(
    ambiguous.service.decide('tenant', 'admin', 'campaign', 'item', {
      decision: 'keep',
      version: 4,
    }),
    /assigned independent reviewer/,
  );
});
test('stale review revisions and changed assignments cannot be certified', async () => {
  const { service, writes } = fixture();
  await assert.rejects(
    service.decide('tenant', 'reviewer', 'campaign', 'item', { decision: 'keep', version: 3 }),
    /Review changed/,
  );
  const changed = fixture({
    snapshot: { assignmentVersion: 1, entitlements: [{ id: 'entitlement' }] },
  });
  await assert.rejects(
    changed.service.decide('tenant', 'reviewer', 'campaign', 'item', {
      decision: 'revoke',
      version: 4,
    }),
    /Assignment changed/,
  );
  assert.equal(writes.length, 0);
  assert.equal(changed.writes.length, 0);
});
test('role expansion changes cannot silently change what the reviewer certifies', async () => {
  const { service, writes } = fixture({
    snapshot: { assignmentVersion: 2, entitlements: [{ id: 'old-entitlement' }] },
  });
  await assert.rejects(
    service.decide('tenant', 'reviewer', 'campaign', 'item', { decision: 'revoke', version: 4 }),
    /Role contents changed/,
  );
  assert.equal(writes.length, 0);
});
test('keep decisions record evidence without provisioning or granting new access', async () => {
  const { service, writes } = fixture();
  assert.deepEqual(
    await service.decide('tenant', 'reviewer', 'campaign', 'item', {
      decision: 'keep',
      version: 4,
    }),
    { decision: 'keep' },
  );
  assert.equal(writes.length, 1);
  assert.match(writes[0], /UPDATE certification_items/);
  assert.match(writes[0], /decision_reviewer_name/);
});
test('certification fulfillment splits across applications with an explicit certification origin', async () => {
  const operations: any[] = [];
  const manager = {
    findBy: async () => [],
    query: async () => [],
    findOneByOrFail: async (_type: unknown, where: any) => ({
      id: where.id,
      provisioningPolicy: emptyPolicyConfiguration(),
      ownerIdentityId: 'owner',
      ownerWorkgroupId: null,
    }),
    create: (_type: unknown, value: any) => value,
    save: async (_type: unknown, value: any) => {
      operations.push(value);
      return value;
    },
  };
  await queueAccessFulfillment(
    manager as any,
    'tenant',
    'subject',
    [
      { id: 'one', application_id: 'app-a' },
      { id: 'two', application_id: 'app-b' },
      { id: 'three', application_id: 'app-a' },
    ],
    { certificationItemId: 'review', action: 'remove' },
  );
  assert.equal(operations.length, 2);
  assert.deepEqual(operations[0].payload.authorizationIds, ['one', 'three']);
  for (const op of operations) {
    assert.equal(op.certificationItemId, 'review');
    assert.equal(op.requestItemId, null);
    assert.equal(op.fulfillment, 'pending');
    assert.equal(op.payload.requestAction, 'remove');
  }
});

test('membership scope validates types, selection limits and tenant object identifiers', async () => {
  const valid = { name: 'Review', reviewerMode: 'manager', dueAt: '2030-01-01T00:00:00Z' };
  assert.equal((await validate(Object.assign(new CampaignBody(), valid))).length, 0);
  const invalid = Object.assign(new CampaignBody(), valid, {
    membershipType: 'group',
    identityIds: ['bad'],
    roleIds: Array(501).fill('bad'),
    authorizationIds: ['bad'],
  });
  assert.deepEqual((await validate(invalid)).map((e) => e.property).sort(), [
    'authorizationIds',
    'identityIds',
    'membershipType',
    'roleIds',
  ]);
});

test('personal review queue fails closed without a unique active identity, including for admins', async () => {
  for (const identities of [[], ['first', 'second']]) {
    const { service } = fixture({}, identities);
    assert.deepEqual(await service.reviewQueue('tenant', 'admin'), {
      items: [],
      total: 0,
      pending: 0,
      offset: 0,
      limit: 20,
    });
  }
});

test('personal review queue validates filters before accessing tenant data', () => {
  const { service } = fixture();
  assert.throws(() => service.reviewQueue('tenant', 'admin', 'all'), /pending or reviewed/);
  assert.throws(
    () => service.reviewQueue('tenant', 'admin', 'pending', 'x'.repeat(201)),
    /200 characters/,
  );
});

test('campaign and review searches reject invalid statuses and oversized search input', () => {
  const { service } = fixture();
  assert.throws(
    () => service.list('tenant', 'admin', 0, false, 'deleted'),
    /Invalid campaign status/,
  );
  assert.throws(
    () => service.list('tenant', 'admin', 0, false, 'all', 'x'.repeat(201)),
    /200 characters/,
  );
  assert.throws(
    () => service.details('tenant', 'admin', 'campaign', 0, false, 'approved'),
    /Invalid review status/,
  );
  assert.throws(
    () => service.details('tenant', 'admin', 'campaign', 0, false, 'all', 'x'.repeat(201)),
    /200 characters/,
  );
});

test('shared workgroup decisions require current membership and still prohibit self-review', async () => {
  const item = { reviewer_identity_id: null, reviewer_workgroup_id: 'group' };
  const member = fixture(item, ['reviewer'], true);
  await member.service.decide('tenant', 'user', 'campaign', 'item', {
    decision: 'keep',
    version: 4,
  });
  assert.match(member.writes[0], /decision_workgroup_name/);
  for (const [identity, eligible] of [
    ['former-member', false],
    ['subject', true],
  ] as const) {
    const denied = fixture(item, [identity], eligible);
    await assert.rejects(
      denied.service.decide('tenant', 'user', 'campaign', 'item', { decision: 'keep', version: 4 }),
      /assigned independent reviewer/,
    );
    assert.equal(denied.writes.length, 0);
  }
  const final = fixture({ ...item, decision: 'keep' }, ['reviewer'], true);
  await assert.rejects(
    final.service.decide('tenant', 'user', 'campaign', 'item', { decision: 'keep', version: 4 }),
    /Review changed/,
  );
});
test('reassignment rejects ambiguous targets and stale revisions before updating assignments', async () => {
  const f = fixture();
  for (const target of [{}, { reviewerIdentityId: 'reviewer', reviewerWorkgroupId: 'group' }]) {
    await assert.rejects(
      f.service.reassignmentPreview('tenant', 'admin', 'campaign', 'item', target),
      /Select one identity or workgroup/,
    );
  }
  await assert.rejects(
    f.service.reassign('tenant', 'admin', 'campaign', 'item', {
      reviewerWorkgroupId: 'group',
      comment: 'Cover leave',
      version: 3,
    }),
    /Review changed/,
  );
  assert.equal(f.writes.length, 0);
});

test('reassignment preview excludes unavailable and unchanged destinations and bounds reviewer names', async () => {
  let total = 0;
  let current: string | null = null;
  const queries: string[] = [];
  const m = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.startsWith('SELECT platform_is_admin')) return [{ is_admin: true }];
      if (sql.startsWith('SELECT i.id FROM identities')) return [{ id: 'admin' }];
      if (sql.startsWith('SELECT * FROM certification_campaigns')) return [{ status: 'active' }];
      if (sql.startsWith('SELECT *,CASE') && sql.includes('FROM certification_items'))
        return [{ identity_id: 'subject', version: 4, reviewer_workgroup_id: current }];
      if (sql.startsWith('SELECT id,name FROM workgroups'))
        return [{ id: 'group', name: 'Review team' }];
      if (sql.startsWith('SELECT r.id,r.display_name'))
        return total ? [{ id: 'reviewer', name: 'Reviewer', total }] : [];
      throw new Error(sql);
    },
  };
  const service = new Certifications(
    { run: async (_t: string, _r: string, work: Function) => work(m) } as any,
    {} as any,
  );
  const preview = () =>
    service.reassignmentPreview('tenant', 'admin', 'campaign', 'item', {
      reviewerWorkgroupId: 'group',
    });
  assert.equal((await preview()).canAssign, false);
  total = 25;
  const valid = await preview();
  assert.equal(valid.canAssign, true);
  assert.equal(valid.eligibleCount, 25);
  assert.equal(valid.version, 4);
  assert.equal(valid.kind, 'workgroup');
  current = 'group';
  assert.equal((await preview()).canAssign, false);
  const eligibility = queries.find((q) => q.startsWith('SELECT r.id,r.display_name'))!;
  assert.match(eligibility, /platform_user_enabled/);
  assert.match(eligibility, /r.id<>\$3/);
  assert.match(eligibility, /LIMIT 3/);
  assert.ok(!queries.some((q) => q.startsWith('UPDATE')));
});

test('assigned non-admin reviewers can reassign while outsiders, self reviewers and former members cannot', async () => {
  const target = { reviewerWorkgroupId: 'new-group', comment: 'Coverage', version: 4 };
  for (const group of [false, true]) {
    const f = fixture(
      group ? { reviewer_identity_id: null, reviewer_workgroup_id: 'group' } : {},
      ['reviewer'],
      group,
      false,
    );
    assert.equal(
      (await f.service.reassignmentPreview('tenant', 'user', 'campaign', 'item', target)).canAssign,
      true,
    );
    await f.service.reassign('tenant', 'user', 'campaign', 'item', target);
    assert.equal(f.writes.length, 1);
  }
  for (const [item, identity, member] of [
    [{}, 'outsider', false],
    [{ reviewer_identity_id: 'subject' }, 'subject', false],
    [{ reviewer_identity_id: null, reviewer_workgroup_id: 'group' }, 'former-member', false],
    [{ reviewer_identity_id: null, reviewer_workgroup_id: 'group' }, 'subject', true],
  ] as const) {
    const f = fixture(item, [identity], member, false);
    await assert.rejects(
      f.service.reassignmentPreview('tenant', 'user', 'campaign', 'item', target),
      /current assigned reviewer/,
    );
    await assert.rejects(
      f.service.reassign('tenant', 'user', 'campaign', 'item', target),
      /current assigned reviewer/,
    );
    await assert.rejects(
      f.service.reviewerOptions('tenant', 'user', 'campaign', 'item'),
      /current assigned reviewer/,
    );
    assert.equal(f.writes.length, 0);
  }
  const changed = fixture({ reviewer_identity_id: 'replacement' }, ['reviewer'], false, false);
  await assert.rejects(
    changed.service.reassign('tenant', 'user', 'campaign', 'item', target),
    /current assigned reviewer/,
  );
  const final = fixture({ decision: 'keep' }, ['reviewer'], false, false);
  await assert.rejects(
    final.service.reassign('tenant', 'user', 'campaign', 'item', target),
    /Review changed/,
  );
});
