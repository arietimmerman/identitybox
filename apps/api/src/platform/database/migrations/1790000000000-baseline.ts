import { MigrationInterface, QueryRunner } from 'typeorm';
import { baselineSchema } from './baseline-schema';

/** A deliberate fresh-install boundary; populated installations are never rewritten. */
export class Baseline1790000000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const [existing] = await q.query(`SELECT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname<>'migrations'
    ) OR EXISTS(SELECT 1 FROM migrations) AS present`);
    if (existing.present)
      throw new Error('Existing schema is unsupported. Explicitly recreate the database before initializing Identitybox. No data was changed.');
    await q.query(baselineSchema);
  }
  async down(): Promise<void> {
    throw new Error('Baseline rollback is unsupported. Explicitly recreate the disposable database.');
  }
}
