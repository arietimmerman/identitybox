import { EntityManager } from 'typeorm';
import { governanceMetricsSql } from '../dashboard/governance-metrics.query';

type Metrics = Record<
  | 'uncorrelatedAccounts'
  | 'totalAccounts'
  | 'observedMemberships'
  | 'roleExplained'
  | 'directOnly'
  | 'unexplained'
  | 'uncorrelatedMemberships'
  | 'roleDesired'
  | 'roleDesiredNotObserved'
  | 'desiredTargets'
  | 'desiredObserved',
  number
>;
/** Illustrative demo history. The last sample is the exact seeded tenant state. */
export function demoMetricSeries(final: Metrics): Metrics[] {
  return Array.from({ length: 61 }, (_, day) => {
    if (day === 60) return { ...final };
    const progress = day / 60;
    const totalAccounts = Math.max(1, final.totalAccounts - Math.round((1 - progress) * 40));
    const observedMemberships = Math.round(final.observedMemberships * (0.7 + 0.3 * progress));
    const finalRoleRate = final.observedMemberships
      ? final.roleExplained / final.observedMemberships
      : 0;
    const roleExplained = Math.round(
      observedMemberships * finalRoleRate * (0.45 + 0.55 * progress),
    );
    const remaining = observedMemberships - roleExplained;
    const uncorrelatedMemberships = Math.min(
      remaining,
      final.uncorrelatedMemberships + Math.round(remaining * (1 - progress) * 0.25),
    );
    const directOnly = Math.min(
      remaining - uncorrelatedMemberships,
      Math.round(final.directOnly * (0.7 + 0.3 * progress)),
    );
    const desiredTargets = Math.round(final.desiredTargets * (0.65 + 0.35 * progress));
    const finalDesiredRate = final.desiredTargets
      ? final.desiredObserved / final.desiredTargets
      : 0;
    const desiredObserved = Math.min(
      desiredTargets,
      observedMemberships,
      roleExplained + directOnly,
      Math.round(desiredTargets * finalDesiredRate * (0.65 + 0.35 * progress)),
    );
    // Keep the illustrative scenario conservative about fulfilled targets.
    const explained = Math.min(roleExplained, desiredObserved);
    const roleDesired = Math.min(
      desiredTargets,
      Math.round(final.roleDesired * (0.65 + 0.35 * progress)),
    );
    const roleDesiredNotObserved = Math.max(0, roleDesired - Math.min(roleDesired, explained));
    return {
      uncorrelatedAccounts: Math.min(
        totalAccounts,
        final.uncorrelatedAccounts + Math.round((1 - progress) * 45),
      ),
      totalAccounts,
      observedMemberships,
      roleExplained: explained,
      directOnly,
      uncorrelatedMemberships,
      unexplained: observedMemberships - explained - directOnly - uncorrelatedMemberships,
      roleDesired,
      roleDesiredNotObserved,
      desiredTargets,
      desiredObserved,
    };
  });
}

export async function populateDemoDashboard(m: EntityManager, tenant: string) {
  // Only called inside the creation transaction for an explicitly requested demo.
  // Record real account state transitions; leave imported current inventory unchanged.
  const accounts = await m.query(
    `SELECT a.id FROM accounts a JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id
    WHERE a.tenant_id=$1 AND p.name='Workspace' AND a.status='active' ORDER BY a.external_id LIMIT 12`,
    [tenant],
  );
  for (const account of accounts) {
    await m.query("UPDATE accounts SET status='disabled' WHERE tenant_id=$1 AND id=$2", [
      tenant,
      account.id,
    ]);
    await m.query("UPDATE accounts SET status='active' WHERE tenant_id=$1 AND id=$2", [
      tenant,
      account.id,
    ]);
  }
  const [app] = await m.query(
    "SELECT id FROM applications WHERE tenant_id=$1 AND name='Workspace'",
    [tenant],
  );
  for (let index = 0; index < 8; index++) {
    const [account] = await m.query(
      `INSERT INTO accounts(tenant_id,application_id,external_id,username,status)
      VALUES($1,$2,$3,$3,'active') RETURNING id`,
      [tenant, app.id, `demo-retired-${index}`],
    );
    await m.query('DELETE FROM accounts WHERE tenant_id=$1 AND id=$2', [tenant, account.id]);
  }
  // Map seed events onto a scenario timeline without altering append-only audit records.
  await m.query(
    `WITH ranked AS (
    SELECT h.sequence,h.entity_type,h.entity_id,
      row_number() OVER(PARTITION BY h.entity_type,h.entity_id ORDER BY h.sequence)-1 AS step,
      count(*) OVER(PARTITION BY h.entity_type,h.entity_id) AS steps,
      dense_rank() OVER(ORDER BY h.entity_type,h.entity_id) AS object_number
    FROM object_history h WHERE h.tenant_id=$1 AND h.entity_type IN ('identities','accounts')
  ), timeline AS (
    SELECT *, now()-make_interval(days => (60-(object_number%60))::int)-interval '1 minute' AS started_at,
      now()-make_interval(mins => 1+(object_number%720)::int) AS recent_at
    FROM ranked
  ) INSERT INTO dashboard_demo_history(tenant_id,sequence,simulated_at)
    SELECT $1,sequence,started_at + CASE WHEN steps>1 AND object_number%4=0
      THEN (recent_at-started_at) * (step::double precision / (steps-1))
      ELSE (now()-interval '1 minute'-started_at) * (step::double precision / steps)
    END FROM timeline`,
    [tenant],
  );
  const [metrics] = await m.query(governanceMetricsSql, [tenant]);
  const series = demoMetricSeries(metrics);
  await m.query(
    `INSERT INTO governance_metric_snapshots(tenant_id,captured_at,metrics)
    SELECT $1,now()-make_interval(days => 60-(entry.ordinality-1)::int)-interval '1 minute', entry.value
    FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY entry(value,ordinality)`,
    [
      tenant,
      JSON.stringify(
        series.map((sample, index) => (index < 60 ? { ...sample, demoScenario: true } : sample)),
      ),
    ],
  );
  await m.query(
    `INSERT INTO governance_metric_collection(tenant_id,next_attempt_at,last_success_at)
    VALUES($1,now()+interval '1 hour',now()-interval '1 minute')`,
    [tenant],
  );
}
