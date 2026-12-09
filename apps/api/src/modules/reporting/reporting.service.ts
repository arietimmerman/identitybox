import { validOffset } from '../../platform/validation/pagination';
import { addValueExamples, storedValueOptions } from './value-options';
import { ValueOptionsQuery } from './reporting.dto';
import { queryCatalog } from './catalog';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';
import {
  Catalog,
  compile,
  csvCell,
  Definition,
  operators,
  parseExpression,
  printExpression,
  QueryError,
} from './query';

@Injectable()
export class Reporting {
  private readonly logger = new Logger(Reporting.name);
  constructor(private readonly context: TenantContext) {}
  async catalogIn(m: EntityManager, tenant: string): Promise<Catalog> {
    return queryCatalog(m, tenant);
  }
  async run<T>(tenant: string, user: string, work: (m: EntityManager) => Promise<T>): Promise<T> {
    try {
      return await this.context.run(tenant, undefined, work, user);
    } catch (e: any) {
      if (e instanceof QueryError || e instanceof TypeError || e instanceof RangeError)
        throw new BadRequestException(
          e instanceof QueryError ? e.message : 'Invalid report definition',
        );
      if (e?.driverError?.code === '57014' || e?.code === '57014')
        throw new BadRequestException(
          'This report took too long. Narrow the filters and try again.',
        );
      throw e;
    }
  }
  catalog(tenant: string, user: string) {
    return this.run(tenant, user, async (m) => {
      const catalog = await this.catalogIn(m, tenant);
      await addValueExamples(m, tenant, catalog);
      return Object.fromEntries(
        Object.entries(catalog).map(([key, d]) => [
          key,
          {
            label: d.label,
            fields: d.fields.map(({ sql, ...f }) => ({ ...f, operators: operators(f) })),
            relations: Object.fromEntries(
              Object.entries(d.relations).map(([name, { link, ...r }]) => [name, r]),
            ),
          },
        ]),
      );
    });
  }
  values(tenant: string, user: string, query: ValueOptionsQuery) {
    return this.run(tenant, user, async (m) => {
      const catalog = await this.catalogIn(m, tenant);
      await addValueExamples(m, tenant, catalog);
      return storedValueOptions(m, tenant, catalog, query.dataset, query.field, query.search ?? '');
    });
  }

  definition(body: any): Definition {
    if (!body || !body.definition || JSON.stringify(body).length > 100000)
      throw new BadRequestException('Supply a report definition (maximum 100 KB)');
    const def = structuredClone(body.definition) as Definition;
    if (body.expression !== undefined) def.filter = parseExpression(body.expression);
    return def;
  }
  validate(tenant: string, user: string, body: any) {
    return this.run(tenant, user, async (m) => {
      const definition = this.definition(body);
      const query = compile(definition, await this.catalogIn(m, tenant), tenant);
      return {
        definition,
        expression: printExpression(definition.filter),
        columns: query.columns,
        unit: query.unit,
      };
    });
  }
  async executeIn(
    m: EntityManager,
    tenant: string,
    definition: Definition,
    body: any,
    exporting = false,
  ) {
    const offset = body.offset ?? 0,
      limit = exporting ? 10001 : (body.limit ?? 25);
    if (
      !validOffset(offset, 10000000) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      (!exporting && limit > 100)
    )
      throw new BadRequestException('Invalid page size or offset');
    await m.query(`SET LOCAL statement_timeout = '${exporting ? 30000 : 10000}ms'`);
    const q = compile(definition, await this.catalogIn(m, tenant), tenant);
    const started = Date.now();
    if (exporting) {
      const data = await m.query(`${q.sql}${q.order} LIMIT ${limit}`, q.params);
      if (data.length > 10000)
        throw new BadRequestException('Export exceeds 10,000 rows. Narrow your filters.');
      const csv = [
        q.columns.map((c) => csvCell(c.label)).join(','),
        ...data.map((row: any) => q.columns.map((_c, i) => csvCell(row[`v${i}`])).join(',')),
      ].join('\r\n');
      this.logger.log({
        event: 'report.export',
        dataset: definition.dataset,
        rows: data.length,
        durationMs: Date.now() - started,
      });
      return {
        csv,
        filename: 'identitybox-report.csv',
        total: data.length,
        executedAt: new Date().toISOString(),
      };
    }
    // One statement keeps the page and total in the same snapshot and timeout.
    // Count the row set without evaluating display-only relationship counts for every row.
    const [page] = await m.query(
      `SELECT (SELECT count(*) FROM (${q.countSql}) report_count) AS total, (SELECT coalesce(jsonb_agg(p),'[]'::jsonb) FROM (${q.sql}${q.order} LIMIT ${limit} OFFSET ${offset}) p) AS items, now() AS time`,
      q.params,
    );
    this.logger.log({
      event: 'report.query',
      dataset: definition.dataset,
      rows: page.items.length,
      durationMs: Date.now() - started,
    });
    return {
      columns: q.columns,
      items: page.items.map((row: any) => ({
        id: row._id,
        detailId: row._detailId,
        values: Object.fromEntries(q.columns.map((c, i) => [c.key, row[`v${i}`]])),
      })),
      total: Number(page.total),
      offset,
      limit,
      unit: q.unit,
      executedAt: page.time,
    };
  }
  query(tenant: string, user: string, body: any, exporting = false) {
    return this.run(tenant, user, async (m) => {
      return this.executeIn(m, tenant, this.definition(body), body, exporting);
    });
  }
  list(tenant: string, user: string) {
    return this.run(tenant, user, (m) =>
      m.query(
        `SELECT id,name,description,visibility,definition->>'dataset' AS dataset,version,updated_at AS "updatedAt",owner_id=$2 AS "editable" FROM saved_reports WHERE tenant_id=$1 AND (owner_id=$2 OR visibility='shared') ORDER BY updated_at DESC,id LIMIT 1000`,
        [tenant, user],
      ),
    );
  }
  async getIn(m: EntityManager, tenant: string, user: string, id: string) {
    const [row] = await m.query(
      `SELECT id,name,description,visibility,definition,version,owner_id=$2 AS editable FROM saved_reports WHERE tenant_id=$1 AND id=$3 AND (owner_id=$2 OR visibility='shared')`,
      [tenant, user, id],
    );
    if (!row) throw new NotFoundException('Report not found');
    return row;
  }
  get(tenant: string, user: string, id: string) {
    return this.run(tenant, user, (m) => this.getIn(m, tenant, user, id));
  }
  save(tenant: string, user: string, body: any, id?: string) {
    return this.run(tenant, user, async (m) => {
      if (
        typeof body?.name !== 'string' ||
        !body.name.trim() ||
        body.name.length > 120 ||
        !['private', 'shared'].includes(body.visibility) ||
        typeof body.description !== 'string' ||
        body.description.length > 2000
      )
        throw new BadRequestException('Enter a name, description, and valid visibility');
      const definition = this.definition(body);
      compile(definition, await this.catalogIn(m, tenant), tenant);
      if (id) {
        const existing = await this.getIn(m, tenant, user, id);
        if (!existing.editable) throw new NotFoundException('Editable report not found');
        if (!Number.isInteger(body.version))
          throw new BadRequestException('Report revision is required');
        const rows = await m.query(
          `UPDATE saved_reports SET name=$4,description=$5,visibility=$6,definition=$7,version=version+1,updated_at=now() WHERE tenant_id=$1 AND owner_id=$2 AND id=$3 AND version=$8 RETURNING id`,
          [
            tenant,
            user,
            id,
            body.name.trim(),
            body.description,
            body.visibility,
            JSON.stringify(definition),
            body.version,
          ],
        );
        if (!rows[0]?.length && !rows[0]?.id)
          throw new ConflictException('This report changed. Reopen it before saving.');
      } else {
        const [row] = await m.query(
          `INSERT INTO saved_reports(tenant_id,owner_id,name,description,visibility,definition) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
          [
            tenant,
            user,
            body.name.trim(),
            body.description,
            body.visibility,
            JSON.stringify(definition),
          ],
        );
        id = row.id;
      }
      return this.getIn(m, tenant, user, id!);
    });
  }
  remove(tenant: string, user: string, id: string, body: any) {
    return this.run(tenant, user, async (m) => {
      const report = await this.getIn(m, tenant, user, id);
      if (!report.editable) throw new NotFoundException('Editable report not found');
      if (!Number.isInteger(body?.version))
        throw new BadRequestException('Report revision is required');
      const result = await m.query(
        'DELETE FROM saved_reports WHERE tenant_id=$1 AND owner_id=$2 AND id=$3 AND version=$4 RETURNING id',
        [tenant, user, id, body.version],
      );
      if (!result[0]?.length && !result[0]?.id)
        throw new ConflictException('This report changed. Reopen it before deleting.');
      return { deleted: true };
    });
  }
  savedQuery(tenant: string, user: string, id: string, body: any, exporting = false) {
    return this.run(tenant, user, async (m) => {
      const row = await this.getIn(m, tenant, user, id);
      return this.executeIn(m, tenant, row.definition, body ?? {}, exporting);
    });
  }
}
