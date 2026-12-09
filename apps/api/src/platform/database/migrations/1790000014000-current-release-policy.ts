import { MigrationInterface, QueryRunner } from 'typeorm';

export class CurrentReleasePolicy1790000014000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER FUNCTION public.request_release_line(uuid,uuid,uuid,text,text,text)
        RENAME TO request_release_line_internal;
      REVOKE ALL ON FUNCTION public.request_release_line_internal(uuid,uuid,uuid,text,text,text) FROM PUBLIC,identitybox_app;
      CREATE FUNCTION public.request_release_line(t uuid,u uuid,k uuid,l text,b text,n text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE existing public.tenant_deployments; current_line text;
      BEGIN
        IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid
          OR NOT public.platform_is_admin(t,u) THEN
          RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
        SELECT * INTO existing FROM public.tenant_deployments WHERE tenant_uuid=t;
        SELECT id INTO current_line FROM public.hosting_release_lines WHERE published ORDER BY ordinal DESC LIMIT 1;
        IF existing.release_line IS NULL AND existing.operation_id IS DISTINCT FROM k
          AND l IS DISTINCT FROM current_line THEN
          RAISE EXCEPTION 'New pins must use the current release line' USING ERRCODE='23514'; END IF;
        RETURN public.request_release_line_internal(t,u,k,l,b,n);
      END $$;
      REVOKE ALL ON FUNCTION public.request_release_line(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.request_release_line(uuid,uuid,uuid,text,text,text) TO identitybox_app;
    `);
  }
  async down(): Promise<void> {
    throw new Error('Release policy rollback requires operator review');
  }
}
