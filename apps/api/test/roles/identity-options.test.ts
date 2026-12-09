import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RolesController } from '../../src/modules/roles/roles.operations';
import { Roles } from '../../src/modules/roles/roles.service';
import { AuthRequest } from '../../src/modules/authentication/auth.context';

function fixture() {
  const clauses: { sql: string; values?: Record<string, unknown> }[] = [];
  let offset = -1;
  let limit = -1;
  const query = {
    select() {
      return this;
    },
    where(sql: string, values?: Record<string, unknown>) {
      clauses.push({ sql, values });
      return this;
    },
    andWhere(sql: string, values?: Record<string, unknown>) {
      clauses.push({ sql, values });
      return this;
    },
    orderBy() {
      return this;
    },
    addOrderBy() {
      return this;
    },
    skip(value: number) {
      offset = value;
      return this;
    },
    take(value: number) {
      limit = value;
      return this;
    },
    async getManyAndCount() {
      return [[], 0];
    },
  };
  const service = {
    run: async (tenant: string, actor: string, work: (manager: unknown) => Promise<unknown>) => {
      assert.equal(tenant, 'tenant');
      assert.equal(actor, 'actor');
      return work({ createQueryBuilder: () => query });
    },
  } as unknown as Roles;
  return { controller: new RolesController(service), clauses, page: () => ({ offset, limit }) };
}
const request = { userId: 'actor' } as AuthRequest;

test('identity selector applies optional type together with tenant, active status and bounded pagination', async () => {
  const f = fixture();
  await f.controller.identities('tenant', request, 'Finance%', '50', 'contingent-worker');
  assert.ok(f.clauses.some((clause) => clause.values?.tenant === 'tenant'));
  assert.ok(f.clauses.some((clause) => clause.sql === "identity.status = 'active'"));
  assert.ok(
    f.clauses.some(
      (clause) =>
        clause.sql === 'identity.kind = :kind' && clause.values?.kind === 'contingent-worker',
    ),
  );
  assert.ok(f.clauses.some((clause) => clause.values?.search === '%finance!%%'));
  assert.deepEqual(f.page(), { offset: 50, limit: 50 });
  const unfiltered = fixture();
  await unfiltered.controller.identities('tenant', request);
  assert.equal(
    unfiltered.clauses.some((clause) => clause.values?.kind),
    false,
  );
});

test('identity selector rejects malformed type and pagination before querying', () => {
  const f = fixture();
  for (const type of ['', 'x'.repeat(65), "human' OR true", ['human']]) {
    assert.throws(
      () => f.controller.identities('tenant', request, '', '0', type as string),
      /Invalid identity type/,
    );
  }
  assert.throws(
    () => f.controller.identities('tenant', request, '', '-1', 'human'),
    /Invalid offset/,
  );
  assert.equal(f.clauses.length, 0);
});
