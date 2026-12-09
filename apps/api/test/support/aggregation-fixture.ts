import type { INestApplication } from '@nestjs/common';
import assert from 'node:assert/strict';
import type { DataSource, EntityManager } from 'typeorm';
import type { Application } from '../../src/modules/applications/application.entity';
import type { InventoryBatch } from '../../src/modules/applications/connectors/connector.types';
import { inventoryBatches } from '../../src/modules/applications/connectors/inventory-batches';
import { publishInventory } from '../../src/modules/applications/inventory-persistence';
import { InventoryStage } from '../../src/modules/applications/inventory-stage';
import { AggregationTasks } from '../../src/modules/tasks/aggregation-tasks.service';
import type { createApiTestClient } from './api-fixture';

/** Exercise the durable queue explicitly before a test inspects the resulting inventory. */
export async function finishAggregation(
  app: INestApplication,
  admin: DataSource,
  tenant: string,
  taskId: string,
) {
  await app.get(AggregationTasks).processTenant(tenant);
  const [task] = await admin.query(
    'SELECT status,run_id FROM aggregation_tasks WHERE tenant_id=$1 AND id=$2',
    [tenant, taskId],
  );
  const [run] = await admin.query('SELECT * FROM aggregation_runs WHERE tenant_id=$1 AND id=$2', [
    tenant,
    task.run_id,
  ]);
  return { ...run, taskStatus: task.status };
}

export async function stageAndPublish(
  m: EntityManager,
  tenant: string,
  id: string,
  app: Application,
  source: InventoryBatch,
) {
  const [run] = await m.query(
    'INSERT INTO aggregation_runs(tenant_id,application_id,application_version) VALUES($1,$2,$3) RETURNING id',
    [tenant, id, app.version ?? 1],
  );
  const stage = new InventoryStage(tenant, run.id, (work) => work(m));
  for (const batch of inventoryBatches(source)) await stage.write(batch);
  await publishInventory(m, tenant, id, app, run.id);
  await m.query("UPDATE aggregation_runs SET status='succeeded',finished_at=now() WHERE id=$1", [
    run.id,
  ]);
}

export function aggregationClient(
  app: INestApplication,
  admin: DataSource,
  tenant: string,
  client: ReturnType<typeof createApiTestClient>,
): ReturnType<typeof createApiTestClient> {
  return async (...args) => {
    const response = await client(...args);
    if (args[0].endsWith('/aggregate') && response.status === 201) {
      assert.equal(response.body.status, 'queued');
      response.body = await finishAggregation(app, admin, args[3] ?? tenant, response.body.id);
    }
    return response;
  };
}
