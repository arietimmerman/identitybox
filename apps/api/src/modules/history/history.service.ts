import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import { HistoryQuery } from './history.dto';

export function compareSnapshots(
  before: unknown,
  after: unknown,
  path = '',
): {
  field: string;
  before: unknown;
  after: unknown;
  beforePresent: boolean;
  afterPresent: boolean;
}[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const object = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);
  if (object(before) && object(after))
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .sort()
      .flatMap((key) =>
        ['version', 'updated_at', 'last_observed_at', 'observed_at'].includes(key) && !path
          ? []
          : compareSnapshots(before[key], after[key], path ? `${path}.${key}` : key),
      );
  return [
    {
      field: path || 'Object',
      before: before ?? null,
      after: after ?? null,
      beforePresent: before !== undefined,
      afterPresent: after !== undefined,
    },
  ];
}

@Injectable()
export class ObjectHistory {
  constructor(private readonly context: TenantContext) {}
  private run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, randomUUID(), work, actor);
  }
  types(tenant: string, actor: string) {
    return this.run(tenant, actor, (m) => m.query('SELECT name FROM history_types ORDER BY name'));
  }
  private async type(m: EntityManager, type?: string) {
    if (!type || !(await m.query('SELECT 1 FROM history_types WHERE name=$1', [type])).length)
      throw new BadRequestException('Select a supported object type');
  }
  objects(tenant: string, actor: string, q: HistoryQuery) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, q.type);
      const args: unknown[] = [tenant, q.type];
      let where = 'tenant_id=$1 AND entity_type=$2';
      if (q.search) {
        args.push(q.search.toLowerCase().replace(/[!%_]/g, '!$&') + '%');
        where += ` AND lower(label) LIKE $${args.length} ESCAPE '!'`;
      }
      if (q.after) {
        args.push(q.after);
        where += ` AND entity_id>$${args.length}`;
      }
      args.push(q.limit + 1);
      const rows = await m.query(
        `SELECT entity_id AS id,label,deleted FROM history_objects WHERE ${where} ORDER BY entity_id LIMIT $${args.length}`,
        args,
      );
      return {
        items: rows.slice(0, q.limit),
        nextCursor: rows.length > q.limit ? rows[q.limit - 1].id : null,
      };
    });
  }
  list(tenant: string, actor: string, q: HistoryQuery) {
    return this.run(tenant, actor, async (m) => {
      if (q.type) await this.type(m, q.type);
      if (q.objectId && !q.type) throw new BadRequestException('Object type is required');
      const args: unknown[] = [tenant];
      const related = q.related === 'true' && q.objectId;
      const alias = related ? 's' : 'h';
      let where = `${alias}.tenant_id=$1`;
      for (const [column, value] of [
        ['entity_type', q.type],
        ['entity_id', q.objectId],
      ] as const)
        if (value) {
          args.push(value);
          where += ` AND ${alias}.${column}=$${args.length}`;
        }
      if (q.before) {
        args.push(q.before);
        where += ` AND ${alias}.sequence<$${args.length}::bigint`;
      }
      if (q.at) {
        args.push(q.at);
        where += ` AND h.occurred_at<=$${args.length}::timestamptz`;
      }
      args.push(q.limit + 1);
      const rows = await m.query(
        `SELECT h.inherited,h.sequence::text,h.entity_type AS type,h.entity_id AS "objectId",h.operation,
        h.occurred_at AS "recordedAt",h.previous_sequence::text AS "previousSequence",h.transaction_id::text AS "changeSet",
        c.actor,COALESCE(actor_user.email,c.actor) AS "actorLabel",
        c.impersonator_user_id AS "impersonatorId",c.oauth_client_id AS "oauthClientId",c.request_id AS "requestId",
        COALESCE(COALESCE(h.snapshot,p.snapshot)->>'reason',COALESCE(h.snapshot,p.snapshot)->'origin'->>'reason') AS reason,
        CASE WHEN h.operation='UPDATE' THEN ARRAY(
          SELECT key FROM jsonb_object_keys(COALESCE(p.snapshot,'{}') || COALESCE(h.snapshot,'{}')) AS keys(key)
          WHERE key NOT IN ('version','updated_at','last_observed_at','observed_at')
            AND (p.snapshot->key) IS DISTINCT FROM (h.snapshot->key) ORDER BY key
        ) ELSE ARRAY[]::text[] END AS "changedFields",
        COALESCE(COALESCE(h.snapshot,p.snapshot)->>'display_name',COALESCE(h.snapshot,p.snapshot)->>'name',
          COALESCE(h.snapshot,p.snapshot)->>'username',COALESCE(h.snapshot,p.snapshot)->>'key',h.entity_id::text) AS label
        FROM ${related ? 'history_subjects s JOIN object_history h ON h.tenant_id=s.tenant_id AND h.sequence=s.sequence' : 'object_history h'}
        JOIN history_change_sets c ON c.tenant_id=h.tenant_id AND c.transaction_id=h.transaction_id
        LEFT JOIN object_history p ON p.tenant_id=h.tenant_id AND p.sequence=h.previous_sequence
        LEFT JOIN users actor_user ON actor_user.tenant_id=h.tenant_id AND actor_user.id=
          CASE WHEN c.actor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN c.actor::uuid END
        WHERE ${where} ORDER BY ${alias}.sequence DESC LIMIT $${args.length}`,
        args,
      );
      return {
        items: rows.slice(0, q.limit),
        nextCursor: rows.length > q.limit ? rows[q.limit - 1].sequence : null,
      };
    });
  }
  revision(tenant: string, actor: string, sequence: string, compare?: string) {
    if (![sequence, ...(compare ? [compare] : [])].every((v) => /^[1-9][0-9]{0,17}$/.test(v)))
      throw new BadRequestException('Invalid revision');
    return this.run(tenant, actor, async (m) => {
      const [row] = await m.query(
        `SELECT h.*,h.sequence::text,h.previous_sequence::text,c.actor,c.request_id,c.impersonator_user_id,c.oauth_client_id
        FROM object_history h JOIN history_change_sets c USING(tenant_id,transaction_id)
        WHERE h.tenant_id=$1 AND h.sequence=$2`,
        [tenant, sequence],
      );
      if (!row) throw new NotFoundException('Revision not found');
      const previousId = compare ?? row.previous_sequence;
      const [previous] = previousId
        ? await m.query(
            `SELECT snapshot,entity_type,entity_id FROM object_history
        WHERE tenant_id=$1 AND sequence=$2`,
            [tenant, previousId],
          )
        : [];
      if (
        compare &&
        (!previous ||
          previous.entity_type !== row.entity_type ||
          previous.entity_id !== row.entity_id)
      )
        throw new BadRequestException('Compare revisions of the same object');
      const before = previous?.snapshot;
      return {
        ...row,
        before: before ?? null,
        changes: compareSnapshots(before ?? {}, row.snapshot ?? {}),
      };
    });
  }
  state(tenant: string, actor: string, q: HistoryQuery) {
    return this.run(tenant, actor, async (m) => {
      await this.type(m, q.type);
      if (!q.objectId || !q.at)
        throw new BadRequestException('Object and recorded time are required');
      const [row] = await m.query(
        `SELECT sequence::text,operation,snapshot,occurred_at AS "recordedAt"
        FROM object_history WHERE tenant_id=$1 AND entity_type=$2 AND entity_id=$3 AND occurred_at<=$4
        ORDER BY occurred_at DESC,sequence DESC LIMIT 1`,
        [tenant, q.type, q.objectId, q.at],
      );
      return row ?? { snapshot: null, unknown: true };
    });
  }
}
