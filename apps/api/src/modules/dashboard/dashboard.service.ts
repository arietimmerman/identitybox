import { BadRequestException, Injectable } from '@nestjs/common';
import { TenantContext } from '../../platform/database/tenant-context';

// One SQL statement gives all cards the same database snapshot and time boundary.
export const dashboardSql = `WITH bounds AS (
  SELECT now() AS until, now()-make_interval(days => $2::int) AS since,
    now()-make_interval(days => $2::int * 2) AS previous_since
), history_window AS MATERIALIZED (
  SELECT h.tenant_id,h.sequence,h.entity_type,h.entity_id,h.operation,h.snapshot,h.previous_sequence,h.occurred_at,h.transaction_id,h.schema_version
  FROM object_history h CROSS JOIN bounds b
  WHERE h.tenant_id=$1 AND h.entity_type IN ('identities','accounts') AND h.occurred_at>=b.previous_since AND h.occurred_at<b.until
    AND NOT EXISTS(SELECT 1 FROM dashboard_demo_history d WHERE d.tenant_id=h.tenant_id AND d.sequence=h.sequence)
  UNION ALL
  SELECT h.tenant_id,h.sequence,h.entity_type,h.entity_id,h.operation,h.snapshot,h.previous_sequence,d.simulated_at,h.transaction_id,h.schema_version
  FROM dashboard_demo_history d JOIN object_history h ON h.tenant_id=d.tenant_id AND h.sequence=d.sequence CROSS JOIN bounds b
  WHERE d.tenant_id=$1 AND d.simulated_at>=b.previous_since AND d.simulated_at<b.until
), changes AS MATERIALIZED (
  SELECT h.entity_type, h.entity_id, h.operation, h.occurred_at,
    h.snapshot->>'status' AS status, p.snapshot->>'status' AS previous_status,
    h.previous_sequence
  FROM history_window h CROSS JOIN bounds b
  LEFT JOIN object_history p ON p.tenant_id=h.tenant_id AND p.sequence=h.previous_sequence
  WHERE h.tenant_id=$1 AND h.entity_type IN ('identities','accounts')
    AND h.occurred_at>=b.previous_since AND h.occurred_at<b.until
), periods AS (
  SELECT 'current' AS period, since AS start_at, until AS end_at FROM bounds
  UNION ALL SELECT 'previous', previous_since, since FROM bounds
), activity AS (
  SELECT period,
    count(DISTINCT entity_id) FILTER (WHERE entity_type='identities' AND operation='INSERT')::int AS "identitiesAdded",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='identities' AND operation='UPDATE' AND status='inactive' AND previous_status IS NOT NULL AND previous_status<>'inactive')::int AS "identitiesInactivated",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='identities' AND operation='UPDATE' AND status='active' AND previous_status IS NOT NULL AND previous_status<>'active')::int AS "identitiesActivated",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='identities' AND operation='DELETE')::int AS "identitiesRemoved",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='accounts' AND operation='INSERT')::int AS "accountsAdded",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='accounts' AND operation='UPDATE' AND status='disabled' AND previous_status IS NOT NULL AND previous_status<>'disabled')::int AS "accountsDisabled",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='accounts' AND operation='UPDATE' AND status='active' AND previous_status IS NOT NULL AND previous_status<>'active')::int AS "accountsActivated",
    count(DISTINCT entity_id) FILTER (WHERE entity_type='accounts' AND (
      (operation='DELETE' AND previous_status IS DISTINCT FROM 'deleted') OR
      (operation='UPDATE' AND status='deleted' AND previous_status IS NOT NULL AND previous_status<>'deleted')
    ))::int AS "accountsRemoved",
    count(*) FILTER (WHERE operation='UPDATE' AND previous_status IS NULL)::int AS "unknownPriorState"
  FROM periods LEFT JOIN changes ON occurred_at>=start_at AND occurred_at<end_at GROUP BY period
), inventory AS (
  SELECT
    (SELECT count(*)::int FROM identities WHERE tenant_id=$1) AS identities,
    (SELECT count(*)::int FROM identities WHERE tenant_id=$1 AND status='active') AS "activeIdentities",
    (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND status<>'deleted') AS accounts,
    (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND status='active') AS "activeAccounts",
    (SELECT count(*)::int FROM applications WHERE tenant_id=$1) AS applications,
    (SELECT count(*)::int FROM roles WHERE tenant_id=$1 AND status='active') AS roles
), attention AS (
  SELECT
    (SELECT count(*)::int FROM access_approvals a
      JOIN access_request_items i ON i.tenant_id=a.tenant_id AND i.id=a.item_id
      JOIN access_requests r ON r.tenant_id=i.tenant_id AND r.id=i.request_id
      WHERE a.tenant_id=$1 AND a.status='pending' AND i.status='pending' AND r.status='pending' AND a.step_index=i.current_step) AS "pendingApprovals",
    (SELECT count(*)::int FROM certification_items i
      JOIN certification_campaigns c ON c.tenant_id=i.tenant_id AND c.id=i.campaign_id
      WHERE i.tenant_id=$1 AND c.status='active' AND c.due_at<now() AND i.decision IS NULL) AS "overdueReviews",
    (SELECT count(*)::int FROM provisioning_operations WHERE tenant_id=$1 AND status='failed') AS "failedProvisioning",
    (SELECT count(*)::int FROM accounts WHERE tenant_id=$1 AND status='active' AND identity_id IS NULL) AS "uncorrelatedAccounts",
    (SELECT count(*)::int FROM accounts a JOIN identities i ON i.tenant_id=a.tenant_id AND i.id=a.identity_id
      WHERE a.tenant_id=$1 AND a.status='active' AND i.status<>'active') AS "accountsForInactiveIdentities"
)
SELECT EXISTS(SELECT 1 FROM dashboard_demo_history WHERE tenant_id=$1) AS "demoHistory", b.until AS "asOf", b.since AS "since", b.previous_since AS "previousSince",
  (SELECT row_to_json(inventory) FROM inventory) AS inventory,
  (SELECT row_to_json(attention) FROM attention) AS attention,
  (SELECT to_jsonb(activity)-'period' FROM activity WHERE period='current') AS current,
  (SELECT to_jsonb(activity)-'period' FROM activity WHERE period='previous') AS previous,
  jsonb_build_object(
    'latest', (SELECT row_to_json(s) FROM (SELECT captured_at AS "capturedAt",metrics FROM governance_metric_snapshots WHERE tenant_id=$1 ORDER BY captured_at DESC LIMIT 1) s),
    'baseline', (SELECT row_to_json(s) FROM (SELECT captured_at AS "capturedAt",metrics FROM governance_metric_snapshots
      WHERE tenant_id=$1 AND captured_at>=b.since-interval '2 hours' AND captured_at<=b.until
      ORDER BY CASE WHEN captured_at<=b.since THEN 0 ELSE 1 END,abs(extract(epoch FROM captured_at-b.since)) LIMIT 1) s),
    'history', (SELECT COALESCE(jsonb_agg(s ORDER BY s."capturedAt"),'[]'::jsonb) FROM (
      SELECT DISTINCT ON ((captured_at AT TIME ZONE 'UTC')::date) captured_at AS "capturedAt",metrics
      FROM governance_metric_snapshots WHERE tenant_id=$1 AND captured_at>=b.since AND captured_at<=b.until
      ORDER BY (captured_at AT TIME ZONE 'UTC')::date,captured_at DESC
    ) s),
    'collection', (SELECT jsonb_build_object('nextAttemptAt',next_attempt_at,'lastSuccessAt',last_success_at,'lastError',last_error)
      FROM governance_metric_collection WHERE tenant_id=$1)
  ) AS governance
FROM bounds b`;

@Injectable()
export class AdministrationDashboard {
  constructor(private readonly context: TenantContext) {}
  collection(tenant: string, actor: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        const [state] = await m.query(
          `SELECT next_attempt_at AS "nextAttemptAt",last_success_at AS "lastSuccessAt",last_error AS "lastError"
        FROM governance_metric_collection WHERE tenant_id=$1`,
          [tenant],
        );
        return state ?? { nextAttemptAt: null, lastSuccessAt: null, lastError: null };
      },
      actor,
    );
  }
  queueCollection(tenant: string, actor: string) {
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        // Serialize with the collector so a manual request is not lost on completion.
        const [lock] = await m.query(
          'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',
          [`governance-metrics:${tenant}`],
        );
        if (!lock.locked) return { queued: false };
        await m.query(
          `INSERT INTO governance_metric_collection(tenant_id,next_attempt_at,last_requested_by,last_requested_at)
        VALUES($1,now(),$2,now()) ON CONFLICT(tenant_id) DO UPDATE SET next_attempt_at=now(),last_requested_by=$2,last_requested_at=now()`,
          [tenant, actor],
        );
        return { queued: true };
      },
      actor,
    );
  }
  summary(tenant: string, actor: string, days: number) {
    if (![7, 30].includes(days)) throw new BadRequestException('Choose 7 or 30 days');
    return this.context.run(
      tenant,
      undefined,
      async (m) => {
        await m.query("SET LOCAL statement_timeout = '15s'");
        const [result] = await m.query(dashboardSql, [tenant, days]);
        return { ...result, days };
      },
      actor,
    );
  }
}
