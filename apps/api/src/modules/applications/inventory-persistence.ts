import { BadGatewayException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { objectTypes } from '../../contracts/application-object-types';
import type { Application } from './application.entity';

/** Publish a complete generation in the caller's transaction; source failures never reach here. */
export async function publishInventory(
  m: EntityManager,
  tenant: string,
  id: string,
  app: Application,
  runId: string,
) {
  await m.query(
    `CREATE TEMP TABLE import_accounts ON COMMIT DROP AS
    SELECT coalesce(payload->>'accountType','user') AS "accountType",payload->>'externalId' AS "externalId",
      coalesce(payload->'aliases','[]'::jsonb) AS aliases,payload->>'username' AS username,payload->>'status' AS status,payload->'attributes' AS attributes,
      'personal'::text AS kind FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2 AND kind='accounts';
    `,
    [tenant, runId],
  );
  await m.query(
    'CREATE UNIQUE INDEX ON import_accounts("accountType","externalId"); CREATE INDEX ON import_accounts("externalId")',
  );
  for (const type of objectTypes(app.connectorConfig).accounts)
    await m.query('UPDATE pg_temp.import_accounts SET kind=$2 WHERE "accountType"=$1', [
      type.key,
      type.accountKind ?? 'personal',
    ]);
  await m.query(
    `CREATE TEMP TABLE import_entitlements ON COMMIT DROP AS
    SELECT payload->>'externalId' AS "externalId",payload->>'name' AS name,payload->>'kind' AS kind,payload->'attributes' AS attributes
    FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2 AND kind='authorizations';
    `,
    [tenant, runId],
  );
  await m.query(
    'CREATE UNIQUE INDEX ON import_entitlements(kind,"externalId"); CREATE INDEX ON import_entitlements("externalId")',
  );
  await m.query(
    `CREATE TEMP TABLE import_memberships ON COMMIT DROP AS
    SELECT payload->>'account' AS account,coalesce(payload->>'accountType','user') AS "accountType",
      payload->>'authorization' AS authorization,coalesce(payload->>'entitlementType','group') AS "entitlementType",
      coalesce((payload->>'skipUnknownAccount')::boolean,false) AS skip_account,coalesce((payload->>'skipUnknownAuthorization')::boolean,false) AS skip_authorization,coalesce((payload->>'accountIsAlias')::boolean,false) AS account_alias,coalesce((payload->>'inferAccountType')::boolean,false) AS infer_account,coalesce((payload->>'inferEntitlementType')::boolean,false) AS infer_entitlement
    FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2 AND kind='memberships';`,
    [tenant, runId],
  );
  await m.query(`CREATE TEMP TABLE import_aliases ON COMMIT DROP AS
    SELECT a."accountType",a."externalId",alias FROM import_accounts a CROSS JOIN LATERAL jsonb_array_elements_text(a.aliases) alias;
    CREATE UNIQUE INDEX ON import_aliases("accountType",alias);
    UPDATE import_memberships e SET account=a."externalId",account_alias=false FROM import_aliases a WHERE e.account_alias AND e."accountType"=a."accountType" AND e.account=a.alias;`);
  const [ambiguous] = await m.query(`SELECT EXISTS(SELECT 1 FROM import_memberships e WHERE
    (e.infer_account AND (SELECT count(*) FROM import_accounts a WHERE a."externalId"=e.account)>1)
    OR (e.infer_entitlement AND (SELECT count(*) FROM import_entitlements g WHERE g."externalId"=e.authorization)>1)) AS found`);
  if (ambiguous.found)
    throw new BadGatewayException(
      'Aggregation membership external ID is ambiguous; supply explicit types',
    );
  await m.query(`UPDATE import_memberships e SET "accountType"=a."accountType" FROM import_accounts a WHERE e.infer_account AND a."externalId"=e.account;
    UPDATE import_memberships e SET "entitlementType"=g.kind FROM import_entitlements g WHERE e.infer_entitlement AND g."externalId"=e.authorization;
    CREATE UNIQUE INDEX ON import_memberships("accountType",account,"entitlementType","authorization");`);
  await m.query(`DELETE FROM import_memberships e WHERE
    (skip_account AND (account_alias OR NOT EXISTS(SELECT 1 FROM import_accounts a WHERE a."accountType"=e."accountType" AND a."externalId"=e.account)))
    OR (skip_authorization AND NOT EXISTS(SELECT 1 FROM import_entitlements g WHERE g.kind=e."entitlementType" AND g."externalId"=e.authorization))`);
  const [invalid] = await m.query(`SELECT EXISTS(SELECT 1 FROM import_memberships e
    LEFT JOIN import_accounts a ON a."accountType"=e."accountType" AND a."externalId"=e.account
    LEFT JOIN import_entitlements g ON g.kind=e."entitlementType" AND g."externalId"=e.authorization
    WHERE e.account_alias OR a."externalId" IS NULL OR g."externalId" IS NULL) AS found`);
  if (invalid.found)
    throw new BadGatewayException('Membership references an unknown account or group');
  await m.query(
    'ANALYZE pg_temp.import_accounts; ANALYZE pg_temp.import_entitlements; ANALYZE pg_temp.import_memberships',
  );
  if (app.missingAccountAction !== 'keep' && app.missingAccountThresholdPercent != null) {
    const [counts] = await m.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT EXISTS (
        SELECT 1 FROM pg_temp.import_accounts x WHERE x."accountType"=a.account_type
        AND x."externalId"=a.external_id))::int AS missing
       FROM accounts a WHERE tenant_id=$1 AND application_id=$2`,
      [tenant, id],
    );
    if (counts.missing * 100 > counts.total * app.missingAccountThresholdPercent)
      throw new BadGatewayException(
        `Aggregation stopped: ${counts.missing} of ${counts.total} accounts are missing, exceeding the ${app.missingAccountThresholdPercent}% limit. No inventory changes were applied.`,
      );
  }
  await m.query(
    `INSERT INTO accounts(tenant_id,application_id,account_type,external_id,username,kind,status,attributes,last_observed_at)
      SELECT $1,$2,"accountType","externalId",username,kind,status,attributes,now() FROM pg_temp.import_accounts
      ON CONFLICT(tenant_id,application_id,account_type,external_id) DO UPDATE SET
        username=EXCLUDED.username,kind=EXCLUDED.kind,status=EXCLUDED.status,attributes=EXCLUDED.attributes
      WHERE (accounts.username,accounts.kind,accounts.status,accounts.attributes)
        IS DISTINCT FROM (EXCLUDED.username,EXCLUDED.kind,EXCLUDED.status,EXCLUDED.attributes)`,
    [tenant, id],
  );
  await m.query(
    `INSERT INTO account_observations(tenant_id,account_id,observed_at)
      SELECT a.tenant_id,a.id,now() FROM accounts a JOIN pg_temp.import_accounts x
        ON a.account_type=x."accountType" AND a.external_id=x."externalId"
        WHERE a.tenant_id=$1 AND a.application_id=$2
      ON CONFLICT(tenant_id,account_id) DO UPDATE SET observed_at=EXCLUDED.observed_at`,
    [tenant, id],
  );
  await m.query(
    `INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind,attributes)
      SELECT $1,$2,"externalId",name,kind,attributes FROM pg_temp.import_entitlements
      ON CONFLICT(tenant_id,application_id,kind,external_id) DO UPDATE SET
        name=EXCLUDED.name,attributes=EXCLUDED.attributes,status='active'
      WHERE (authorizations.name,authorizations.attributes,authorizations.status)
        IS DISTINCT FROM (EXCLUDED.name,EXCLUDED.attributes,'active')`,
    [tenant, id],
  );
  if (app.missingAccountAction === 'disable') {
    await m.query(
      `UPDATE accounts a SET status='disabled' WHERE tenant_id=$1 AND application_id=$2
        AND status<>'disabled' AND NOT EXISTS (SELECT 1 FROM pg_temp.import_accounts x
        WHERE x."accountType"=a.account_type AND x."externalId"=a.external_id)`,
      [tenant, id],
    );
  }
  if (app.missingAccountAction !== 'keep') {
    await m.query(
      `UPDATE authorizations a SET status='inactive' WHERE tenant_id=$1 AND application_id=$2
        AND status<>'inactive' AND NOT EXISTS (SELECT 1 FROM pg_temp.import_entitlements x
        WHERE x.kind=a.kind AND x."externalId"=a.external_id)`,
      [tenant, id],
    );
  }
  await m.query(`CREATE TEMP TABLE IF NOT EXISTS import_edges (
      account_id uuid,authorization_id uuid,PRIMARY KEY(account_id,authorization_id)) ON COMMIT DROP;
      TRUNCATE pg_temp.import_edges;`);
  // Freshly inserted live rows have no planner statistics until autovacuum runs.
  // Materialize only this application's keys so large first imports get accurate
  // join estimates without requiring maintenance privileges on shared tables.
  await m.query(
    `CREATE TEMP TABLE import_account_keys ON COMMIT DROP AS
      SELECT id,account_type,external_id FROM accounts WHERE tenant_id=$1 AND application_id=$2`,
    [tenant, id],
  );
  await m.query(
    `CREATE TEMP TABLE import_entitlement_keys ON COMMIT DROP AS
      SELECT id,kind,external_id FROM authorizations WHERE tenant_id=$1 AND application_id=$2`,
    [tenant, id],
  );
  await m.query(`CREATE UNIQUE INDEX ON import_account_keys(account_type,external_id);
    CREATE UNIQUE INDEX ON import_entitlement_keys(kind,external_id);
    ANALYZE pg_temp.import_account_keys; ANALYZE pg_temp.import_entitlement_keys;`);
  await m.query(
    `INSERT INTO pg_temp.import_edges SELECT a.id,e.id
      FROM pg_temp.import_memberships x
      JOIN pg_temp.import_account_keys a ON a.account_type=x."accountType" AND a.external_id=x.account
      JOIN pg_temp.import_entitlement_keys e ON e.kind=x."entitlementType" AND e.external_id=x."authorization"`,
  );
  await m.query('ANALYZE pg_temp.import_edges');
  await m.query(
    `DELETE FROM account_authorizations aa USING accounts a
      WHERE aa.tenant_id=$1 AND aa.application_id=$2 AND a.tenant_id=aa.tenant_id AND a.id=aa.account_id
      AND ($3::boolean OR EXISTS (SELECT 1 FROM pg_temp.import_accounts x
        WHERE x."accountType"=a.account_type AND x."externalId"=a.external_id))
      AND NOT EXISTS (SELECT 1 FROM pg_temp.import_edges e WHERE e.account_id=aa.account_id AND e.authorization_id=aa.authorization_id)`,
    [tenant, id, app.missingAccountAction !== 'keep'],
  );
  await m.query(
    `INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source)
      SELECT $1,$2,account_id,authorization_id,$3 FROM pg_temp.import_edges
      ON CONFLICT(tenant_id,account_id,authorization_id) DO UPDATE SET source=EXCLUDED.source
      WHERE account_authorizations.source IS DISTINCT FROM EXCLUDED.source`,
    [tenant, id, app.connectorType],
  );
  if (app.missingAccountAction === 'delete') {
    // Remove memberships first while their historical identity references can still be resolved.
    // Account deletion records a tombstone with the former identity correlation.
    await m.query(
      `DELETE FROM accounts a WHERE tenant_id=$1 AND application_id=$2
      AND NOT EXISTS (SELECT 1 FROM pg_temp.import_accounts x
        WHERE x."accountType"=a.account_type AND x."externalId"=a.external_id)`,
      [tenant, id],
    );
  }
  const [published] = await m.query(
    'SELECT count(*)::int AS memberships FROM pg_temp.import_edges',
  );
  await m.query(
    'DROP TABLE pg_temp.import_accounts,pg_temp.import_entitlements,pg_temp.import_memberships,pg_temp.import_aliases,pg_temp.import_edges,pg_temp.import_account_keys,pg_temp.import_entitlement_keys',
  );

  return published.memberships as number;
}
