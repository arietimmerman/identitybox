import { MigrationInterface, QueryRunner } from 'typeorm';

export class OAuthHardening1790000004000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE public.oauth_clients
        ADD COLUMN refresh_enabled boolean NOT NULL DEFAULT false,
        ADD COLUMN registration_expires_at timestamptz NOT NULL DEFAULT now()+interval '1 day';
      ALTER TABLE public.auth_tokens
        ADD COLUMN refresh_family uuid,
        ADD COLUMN refresh_used boolean NOT NULL DEFAULT false;
      ALTER TABLE public.auth_tokens DROP CONSTRAINT auth_tokens_kind_check;
      ALTER TABLE public.auth_tokens ADD CONSTRAINT auth_tokens_kind_check
        CHECK(kind IN ('magic','session','oauth_refresh'));
      ALTER TABLE public.auth_tokens DROP CONSTRAINT auth_tokens_check1;
      ALTER TABLE public.auth_tokens ADD CONSTRAINT auth_tokens_check1 CHECK(
        (oauth_client_id IS NULL AND oauth_grant IS NULL) OR
        (oauth_client_id IS NOT NULL AND oauth_grant IS NOT NULL AND kind IN ('session','oauth_refresh')));
      ALTER TABLE public.auth_tokens ADD CONSTRAINT oauth_refresh_bound CHECK(
        kind<>'oauth_refresh' OR (oauth_client_id IS NOT NULL AND oauth_grant='authorization_code'
          AND refresh_family IS NOT NULL AND resource IS NOT NULL AND impersonator_user_id IS NULL));
      GRANT UPDATE(refresh_used) ON public.auth_tokens TO identitybox_app;
      CREATE INDEX auth_tokens_refresh_family ON public.auth_tokens(tenant_id,refresh_family)
        WHERE refresh_family IS NOT NULL;
      CREATE INDEX oauth_pending_expiry ON public.oauth_clients(tenant_id,registration_expires_at)
        WHERE dynamic_registration;
    `);
    // Only authentication tables change. Both are already explicitly excluded from tenant copies.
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
    throw new Error('OAuth hardening rollback requires an explicit credential migration');
  }
}
