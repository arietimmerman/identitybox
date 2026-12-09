import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReleaseLines1790000013000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE public.hosting_release_lines (
        id text PRIMARY KEY CHECK(id ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$'),
        label text NOT NULL, release text NOT NULL, ordinal integer NOT NULL UNIQUE,
        published boolean NOT NULL DEFAULT false
      );
      REVOKE ALL ON public.hosting_release_lines FROM PUBLIC,identitybox_app;
      ALTER TABLE public.tenant_deployments ADD COLUMN release_line text, ADD COLUMN target_line text;
      CREATE FUNCTION public.available_release_lines() RETURNS jsonb
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'release',release,'ordinal',ordinal)
          ORDER BY ordinal),'[]'::jsonb) FROM public.hosting_release_lines WHERE published $$;
      REVOKE ALL ON FUNCTION public.available_release_lines() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.available_release_lines() TO identitybox_app;
      CREATE OR REPLACE FUNCTION public.tenant_deployment_status(t uuid) RETURNS jsonb
        LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        BEGIN
          IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid THEN
            RAISE EXCEPTION 'Tenant context required' USING ERRCODE='42501'; END IF;
          RETURN (SELECT jsonb_build_object('state',state,'release',release,'brand',brand,
            'line',release_line,'targetLine',target_line,'lineOrdinal',(SELECT ordinal FROM public.hosting_release_lines WHERE id=release_line),
            'operationId',operation_id,'requestedAt',requested_at,'updatedAt',updated_at,'error',error)
            FROM public.tenant_deployments WHERE tenant_uuid=t);
        END $$;
      CREATE FUNCTION public.request_release_line(t uuid,u uuid,k uuid,l text,b text,n text) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        DECLARE existing public.tenant_deployments; chosen public.hosting_release_lines;
        BEGIN
          IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid
            OR NOT public.platform_is_admin(t,u) THEN
            RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
          PERFORM 1 FROM public.tenants WHERE id=t AND name=n AND mode='production' AND lifecycle='ready' FOR UPDATE;
          IF NOT FOUND THEN RAISE EXCEPTION 'Confirm the name of a ready private production tenant' USING ERRCODE='23514'; END IF;
          SELECT * INTO existing FROM public.tenant_deployments WHERE tenant_uuid=t;
          IF FOUND AND existing.operation_id=k THEN
            IF coalesce(existing.target_line,existing.release_line) IS DISTINCT FROM l OR existing.brand IS DISTINCT FROM b THEN
              RAISE EXCEPTION 'Idempotency key belongs to another request' USING ERRCODE='23514'; END IF;
            RETURN public.tenant_deployment_status(t);
          END IF;
          IF existing.state IS NOT NULL AND existing.state<>'local' THEN
            RAISE EXCEPTION 'An operation already exists' USING ERRCODE='23514'; END IF;
          SELECT * INTO chosen FROM public.hosting_release_lines WHERE id=l AND published;
          IF NOT FOUND THEN RAISE EXCEPTION 'Release line is not available' USING ERRCODE='23514'; END IF;
          IF existing.release_line IS NOT NULL AND NOT EXISTS(
            SELECT 1 FROM public.hosting_release_lines WHERE id=existing.release_line AND ordinal<chosen.ordinal) THEN
            RAISE EXCEPTION 'Choose a newer release line' USING ERRCODE='23514'; END IF;
          IF EXISTS(SELECT 1 FROM public.oauth_clients WHERE tenant_id=t AND public_mcp_client_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Disconnect public MCP grants before moving; tenant-specific MCP remains supported' USING ERRCODE='23514'; END IF;
          IF EXISTS(SELECT 1 FROM public.tenant_forks WHERE (tenant_id=t OR destination_id=t) AND status IN ('queued','running')) THEN
            RAISE EXCEPTION 'Wait for tenant copies to finish' USING ERRCODE='23514'; END IF;
          INSERT INTO public.tenant_deployments(tenant_uuid,tenant_name,manager_ids,operation_id,state,release,brand,requested_by,target_line)
            VALUES(t,n,ARRAY(SELECT manager_id FROM public.managed_tenants WHERE tenant_id=t),k,'queued',chosen.release,b,u,l)
          ON CONFLICT(tenant_uuid) DO UPDATE SET operation_id=k,state='queued',target_line=l,brand=b,
            requested_by=u,requested_at=now(),updated_at=now(),error=NULL,
            manager_ids=EXCLUDED.manager_ids,tenant_name=n;
          INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action)
            VALUES(t,u::text,'hosting.line-requested:'||l||':'||k::text);
          RETURN public.tenant_deployment_status(t);
        END $$;
      REVOKE ALL ON FUNCTION public.request_release_line(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.request_release_line(uuid,uuid,uuid,text,text,text) TO identitybox_app;
    `);
  }
  async down(): Promise<void> {
    throw new Error('Release-line rollback requires operator relocation');
  }
}
