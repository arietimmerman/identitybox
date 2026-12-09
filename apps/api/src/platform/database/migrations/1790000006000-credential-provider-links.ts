import { MigrationInterface, QueryRunner } from 'typeorm';
export class CredentialProviderLinks1790000006000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE public.tenants ADD COLUMN credential_provider_links jsonb');
    const schemaSql = `SELECT md5(string_agg(t.relname||':'||a.attname||':'||format_type(a.atttypid,a.atttypmod),',' ORDER BY t.relname,a.attnum)) AS signature
      FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid
      WHERE n.nspname='public' AND t.relkind IN ('r','p') AND NOT t.relispartition AND a.attnum>0 AND NOT a.attisdropped
      AND (t.relname='tenants' OR EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=t.oid AND x.attname='tenant_id'))`;
    const [{ signature }] = await q.query(schemaSql);
    await q.query(`CREATE OR REPLACE FUNCTION public.assert_fork_schema() RETURNS void
      LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
      DECLARE actual text;
      BEGIN
        SELECT signature INTO actual FROM (${schemaSql}) s;
        IF actual IS DISTINCT FROM '${signature}' THEN
          RAISE EXCEPTION 'Tenant fork schema requires migration review' USING ERRCODE='23514',CONSTRAINT='fork_schema_review';
        END IF;
      END $$;`);
  }
  async down(): Promise<void> {
    throw new Error('Forward-only migration');
  }
}
