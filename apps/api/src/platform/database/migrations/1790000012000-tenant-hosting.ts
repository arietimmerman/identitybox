import { MigrationInterface, QueryRunner } from 'typeorm';

export class TenantHosting1790000012000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Control-plane records deliberately use tenant_uuid: they are not tenant-copy data.
    await q.query(`
      CREATE TABLE public.tenant_deployments (
        tenant_uuid uuid PRIMARY KEY,
        tenant_name varchar(120) NOT NULL, manager_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
        operation_id uuid NOT NULL UNIQUE,
        state text NOT NULL CHECK(state IN ('queued','moving','failed','dedicated','local')),
        release text NOT NULL CHECK(release ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$'),
        brand text NOT NULL CHECK(length(brand) BETWEEN 1 AND 120),
        requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(), error text
      );
      REVOKE ALL ON public.tenant_deployments FROM PUBLIC,identitybox_app;
      CREATE FUNCTION public.tenant_runtime_available(t uuid) RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        SELECT NOT EXISTS(SELECT 1 FROM public.tenant_deployments
          WHERE tenant_uuid=t AND state IN ('moving','failed','dedicated')) $$;
      REVOKE ALL ON FUNCTION public.tenant_runtime_available(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.tenant_runtime_available(uuid) TO identitybox_app;
      CREATE FUNCTION public.tenant_deployment_status(t uuid) RETURNS jsonb
        LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        BEGIN
          IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid THEN
            RAISE EXCEPTION 'Tenant context required' USING ERRCODE='42501'; END IF;
          RETURN (SELECT jsonb_build_object('state',state,'release',release,'brand',brand,
            'operationId',operation_id,'requestedAt',requested_at,'updatedAt',updated_at,'error',error)
            FROM public.tenant_deployments WHERE tenant_uuid=t);
        END $$;
      REVOKE ALL ON FUNCTION public.tenant_deployment_status(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.tenant_deployment_status(uuid) TO identitybox_app;
      CREATE FUNCTION public.request_tenant_deployment(t uuid,u uuid,k uuid,r text,b text,n text) RETURNS jsonb
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        DECLARE existing public.tenant_deployments;
        BEGIN
          IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid
            OR NOT public.platform_is_admin(t,u) THEN
            RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
          PERFORM 1 FROM public.tenants WHERE id=t AND name=n AND mode='production' AND lifecycle='ready' FOR UPDATE;
          IF NOT FOUND THEN RAISE EXCEPTION 'Confirm the name of a ready private production tenant' USING ERRCODE='23514'; END IF;
          SELECT * INTO existing FROM public.tenant_deployments WHERE tenant_uuid=t;
          IF FOUND THEN
            IF existing.operation_id<>k THEN RAISE EXCEPTION 'A deployment already exists' USING ERRCODE='23514'; END IF;
            RETURN public.tenant_deployment_status(t);
          END IF;
          IF EXISTS(SELECT 1 FROM public.oauth_clients WHERE tenant_id=t AND public_mcp_client_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Disconnect public MCP grants before splitting; tenant-specific MCP remains supported' USING ERRCODE='23514'; END IF;
          IF EXISTS(SELECT 1 FROM public.tenant_forks WHERE (tenant_id=t OR destination_id=t) AND status IN ('queued','running')) THEN
            RAISE EXCEPTION 'Wait for tenant copies to finish' USING ERRCODE='23514'; END IF;
          INSERT INTO public.tenant_deployments(tenant_uuid,tenant_name,manager_ids,operation_id,state,release,brand,requested_by)
            VALUES(t,n,ARRAY(SELECT manager_id FROM public.managed_tenants WHERE tenant_id=t),k,'queued',r,b,u);
          INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action) VALUES(t,u::text,'hosting.requested:'||k::text);
          RETURN public.tenant_deployment_status(t);
        END $$;
      REVOKE ALL ON FUNCTION public.request_tenant_deployment(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.request_tenant_deployment(uuid,uuid,uuid,text,text,text) TO identitybox_app;
      CREATE FUNCTION public.hosting_manager_tenants(h text,page_offset integer) RETURNS TABLE(id uuid,name varchar,user_id uuid)
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        DECLARE owner_id uuid;
        BEGIN
          SELECT manager_id INTO owner_id FROM public.manager_tokens WHERE hash=h AND kind='session' AND expires_at>now();
          IF owner_id IS NULL THEN RAISE EXCEPTION 'Invalid manager session' USING ERRCODE='28000'; END IF;
          RETURN QUERY SELECT x.id,x.name,x.user_id FROM (
            SELECT t.id,t.name,m.user_id,t.created_at AS ordering FROM public.managed_tenants m
              JOIN public.tenants t ON t.id=m.tenant_id WHERE m.manager_id=owner_id
            UNION ALL
            SELECT d.tenant_uuid,d.tenant_name,NULL::uuid,d.requested_at FROM public.tenant_deployments d
              WHERE owner_id=ANY(d.manager_ids) AND NOT EXISTS(SELECT 1 FROM public.tenants t WHERE t.id=d.tenant_uuid)
          ) x ORDER BY x.ordering DESC,x.id LIMIT 25 OFFSET greatest(0,page_offset);
        END $$;
      REVOKE ALL ON FUNCTION public.hosting_manager_tenants(text,integer) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.hosting_manager_tenants(text,integer) TO identitybox_app;
      CREATE FUNCTION public.fence_tenant_deployment() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        DECLARE old_id uuid; new_id uuid;
        BEGIN
          IF TG_OP<>'INSERT' THEN old_id := (to_jsonb(OLD)->>TG_ARGV[0])::uuid; END IF;
          IF TG_OP<>'DELETE' THEN new_id := (to_jsonb(NEW)->>TG_ARGV[0])::uuid; END IF;
          IF NOT public.tenant_runtime_available(old_id) OR NOT public.tenant_runtime_available(new_id) THEN
            RAISE EXCEPTION 'Tenant is served by another deployment or under maintenance' USING ERRCODE='55000'; END IF;
          RETURN coalesce(NEW,OLD);
        END $$;
      REVOKE ALL ON FUNCTION public.fence_tenant_deployment() FROM PUBLIC;
    `);
    // Filter before LIMIT so frozen tenants cannot starve other tenants' work.
    const selectors: Record<string, string> = {
      claim_due_scheduled_tasks: 'tenant_id', claim_identity_refresh_batch: 'task.tenant_id',
      due_access_notification_tenants: 'n.tenant_id', due_certification_tenants: 'i.tenant_id',
      due_duty_scans: 'tenant_id', due_governance_metric_tenants: 't.id',
      due_provisioning_tenants: 'tenant_id', due_role_assignment_tasks: 'tenant_id',
    };
    for (const [name, key] of Object.entries(selectors)) {
      const [row] = await q.query('SELECT pg_get_functiondef($1::regprocedure) AS definition', [`public.${name}()`]);
      const definition = row.definition.replace(/WHERE ([\s\S]+?)(GROUP BY|ORDER BY)/,
        (_: string, condition: string, end: string) => `WHERE public.tenant_runtime_available(${key}) AND (${condition.trim()}) ${end}`);
      if (definition === row.definition) throw new Error(`Review hosting filter for ${name}`);
      await q.query(definition);
    }
    const [aggregation] = await q.query("SELECT pg_get_functiondef('public.due_aggregation_task_tenants()'::regprocedure) AS definition");
    const filtered = aggregation.definition.replace(') pending GROUP BY', ') pending WHERE public.tenant_runtime_available(tenant_id) GROUP BY');
    if (filtered === aggregation.definition) throw new Error('Review aggregation hosting filter');
    await q.query(filtered);
    const tables = await q.query(`SELECT c.relname,CASE WHEN c.relname='tenants' THEN 'id' ELSE 'tenant_id' END AS key
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition
      AND (c.relname='tenants' OR EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped))`);
    for (const table of tables) {
      await q.query(`CREATE TRIGGER deployment_fence BEFORE INSERT OR UPDATE OR DELETE ON public."${table.relname}"
        FOR EACH ROW EXECUTE FUNCTION public.fence_tenant_deployment('${table.key}')`);
    }
  }
  async down(): Promise<void> {
    throw new Error('Hosting rollback requires relocating dedicated tenants first');
  }
}
