import { MigrationInterface, QueryRunner } from 'typeorm';
export class PublicMcp1790000011000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE public.public_mcp_clients (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), metadata jsonb NOT NULL,
      secret_hash text NOT NULL, bound boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    GRANT SELECT,INSERT,UPDATE,DELETE ON public.public_mcp_clients TO identitybox_app;
    ALTER TABLE public.oauth_clients ADD COLUMN public_mcp_client_id uuid REFERENCES public.public_mcp_clients(id);
    CREATE UNIQUE INDEX oauth_public_mcp_client ON public.oauth_clients(tenant_id,public_mcp_client_id) WHERE public_mcp_client_id IS NOT NULL;`);
    // OAuth clients are excluded from tenant copies; refresh the schema review signature.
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
    throw new Error('Public MCP rollback requires explicit grant revocation');
  }
}
