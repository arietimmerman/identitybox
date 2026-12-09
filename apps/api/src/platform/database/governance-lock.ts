import type { EntityManager } from 'typeorm';

/** Acquire before reads/row locks. Every governance writer uses the same tenant key. */
export async function lockGovernance(
  m: EntityManager,
  tenant: string,
  mode: 'shared' | 'exclusive' = 'exclusive',
) {
  await m.query(
    `SELECT pg_advisory_xact_lock${mode === 'shared' ? '_shared' : ''}(hashtextextended('governance:' || $1::text,0))`,
    [tenant],
  );
}

/** Background workers skip a busy tenant instead of delaying unrelated tenants. */
export async function tryLockGovernance(m: EntityManager, tenant: string): Promise<boolean> {
  const [lock] = await m.query(
    "SELECT pg_try_advisory_xact_lock(hashtextextended('governance:' || $1::text,0)) AS acquired",
    [tenant],
  );
  return lock.acquired;
}
