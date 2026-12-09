import { MigrationInterface, QueryRunner } from 'typeorm';

// Versioned copy-policy snapshot. Future schema changes require a new migration.
/** Every tenant table must have an explicit copy policy. Queue and authentication state is never inherited. */
const forkCopyTables = [
  'identity_providers', 'identity_types', 'identity_attribute_definitions', 'identities', 'workgroups', 'users',
  'applications', 'accounts', 'authorizations', 'platform_permissions', 'platform_memberships',
  'platform_workgroup_entitlements', 'account_authorizations', 'account_observations',
  'authorization_assignments', 'role_assignments', 'role_authorizations', 'role_inclusions', 'roles',
  'workgroup_members', 'access_workflows', 'access_workflow_bindings', 'access_request_policies',
  'access_requests', 'access_request_items', 'access_approvals', 'access_notifications',
  'request_item_role_assignments', 'request_item_authorization_assignments',
  'certification_campaigns', 'certification_items', 'duty_policies', 'duty_policy_targets',
  'duty_scans', 'duty_violations', 'identity_attribute_mappings', 'identity_attribute_refresh_plans',
  'object_tags', 'object_tag_assignments', 'tagged_objects', 'provisioning_memberships',
  'provisioning_operations', 'aggregation_runs', 'aggregation_tasks', 'identity_refresh_tasks',
  'saved_reports', 'scheduled_tasks', 'scim_operations', 'governance_metric_snapshots',
  'history_change_sets', 'object_history', 'history_objects', 'history_subjects', 'dashboard_demo_history',
] as const;
const forkExcludedTables: Record<string, string> = {
  tenant_forks: 'Independent fork ownership and operation state',
  auth_tokens: 'Never copy authentication credentials or sessions',
  application_secrets: 'Fresh credentials required',
  external_identities: 'Provider bindings must be established independently',
  impersonation_sessions: 'Do not inherit authentication state',
  managed_tenants: 'Assign independent ownership',
  oauth_clients: 'Fresh API credentials required',
  oauth_codes: 'Never copy authorization grants',
  oidc_flows: 'Never copy login flows',
  role_assignment_tasks: 'Do not replay pending work',
  identity_ownership_tasks: 'Do not replay pending work',
  governance_metric_collection: 'Start independent metric collection',
  aggregation_stage: 'Do not copy incomplete imports',
  tenant_lifecycle_events: 'Start an independently attributed lifecycle audit',
};

export class TenantLifecycle1790000002000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE public.tenants
        ADD COLUMN mode text NOT NULL DEFAULT 'production' CHECK(mode IN ('production','sandbox','demo')),
        ADD COLUMN lifecycle text NOT NULL DEFAULT 'ready' CHECK(lifecycle IN ('copying','ready','deleting')),
        ADD COLUMN source_tenant_id uuid,
        ADD COLUMN snapshot_at timestamptz,
        ADD COLUMN promoted_at timestamptz;
      CREATE TABLE public.tenant_lifecycle_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
        actor text NOT NULL,
        action text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        impersonator_user_id uuid DEFAULT nullif(current_setting('app.impersonator_id',true),'')::uuid,
        oauth_client_id uuid DEFAULT nullif(current_setting('app.oauth_client_id',true),'')::uuid,
        request_id text DEFAULT nullif(current_setting('app.request_id',true),'')
      );
      ALTER TABLE public.tenant_lifecycle_events ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.tenant_lifecycle_events FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON public.tenant_lifecycle_events
        USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
        WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
      GRANT SELECT ON public.tenant_lifecycle_events TO identitybox_app;
    `);

    await q.query(`
      CREATE TABLE public.tenant_forks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        creator_id uuid NOT NULL,
        manager_id uuid,
        destination_id uuid NOT NULL DEFAULT gen_random_uuid(),
        destination_user_id uuid,
        name varchar(120) NOT NULL CHECK(length(btrim(name))>0),
        idempotency_key uuid NOT NULL,
        status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','ready','failed','deleted')),
        error text,
        lease_token uuid,
        lease_until timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        UNIQUE(creator_id,idempotency_key)
      );
      ALTER TABLE public.tenant_forks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.tenant_forks FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON public.tenant_forks USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
      GRANT SELECT ON public.tenant_forks TO identitybox_app;
      CREATE FUNCTION public.fork_uuid(destination uuid, original uuid) RETURNS uuid
        LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT (substr(h,1,12)||'8'||substr(h,14,3)||'8'||substr(h,18))::uuid FROM (SELECT md5(destination::text||':'||original::text) h) digest $$;
      CREATE FUNCTION public.fork_json(destination uuid, value jsonb, key text DEFAULT '') RETURNS jsonb
        LANGUAGE plpgsql IMMUTABLE AS $$
        DECLARE result jsonb; k text; v jsonb;
        BEGIN
          IF key='tenant_id' THEN RETURN to_jsonb(destination::text); END IF;
          IF jsonb_typeof(value)='object' THEN
            result:='{}';
            FOR k,v IN SELECT * FROM jsonb_each(value) LOOP
              IF k ~* '^(password|secret|secret_ciphertext|secret_hash|ciphertext|clientSecret|client_secret|apiKey|accessToken|refreshToken|headers|authorization)$' THEN CONTINUE; END IF;
              result:=result||jsonb_build_object(k,CASE WHEN k='attributes' THEN v ELSE public.fork_json(destination,v,CASE WHEN key LIKE 'opaque:%' OR k IN ('settings','body','query','response','connectorResponse','input','sample') THEN 'opaque:'||k ELSE k END) END);
            END LOOP;
            RETURN result;
          ELSIF jsonb_typeof(value)='array' THEN
            SELECT coalesce(jsonb_agg(public.fork_json(destination,e,key)),'[]') INTO result FROM jsonb_array_elements(value) e;
            RETURN result;
          ELSIF jsonb_typeof(value)='string' AND key IN
            ('accountId','account_id','actorId','actor_id','appId','applicationId','application_id','approverIdentityId','approver_identity_id','assignmentId','assignment_id','authorizationId','authorizationIds','authorization_id','authorization_ids','campaignId','campaign_id','certificationItemId','certification_item_id','clientId','client_id','closedBy','closed_by','createdBy','created_by','cursor','decidedBy','decided_by','decisionReviewerId','decision_reviewer_id','entityId','entity_id','id','identityId','identityIds','identity_id','identity_ids','impersonationId','impersonation_id','impersonatorId','impersonatorUserId','impersonator_id','impersonator_user_id','includedRoleId','included_role_id','itemId','item_id','lastIdentityId','last_identity_id','leaseToken','lease_token','linkingUserId','linking_user_id','managerId','manager_id','oauthClientId','oauth_client_id','objectId','object_id','ownerId','ownerIdentityId','ownerWorkgroupId','owner_id','owner_identity_id','owner_workgroup_id','permissionId','permission_id','policyId','policy_id','previousOwnerId','previous_owner_id','providerId','provider_id','requestId','requestItemId','request_id','request_item_id','requesterIdentityId','requester_identity_id','reviewerIdentityId','reviewerWorkgroupId','reviewer_identity_id','reviewer_workgroup_id','roleId','roleIds','role_id','role_ids','runId','run_id','scanId','scan_id','source','sourceId','tagId','tag_id','targetAuthorizationId','targetRoleId','target_authorization_id','target_role_id','tenant_id','userId','user_id','workflowId','workflow_id','workgroupId','workgroupIds','workgroup_id')
            AND value#>>'{}' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
              RETURN to_jsonb(public.fork_uuid(destination,(value#>>'{}')::uuid)::text);
          END IF;
          RETURN value;
        END $$;
      REVOKE ALL ON FUNCTION public.fork_json(uuid,jsonb,text) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.fork_uuid(uuid,uuid) FROM PUBLIC;
    `);
    // Cyclic identity ownership and application references are validated at commit.
    const foreignKeys = await q.query(`SELECT c.conrelid::regclass::text AS tab,c.conname FROM pg_constraint c
      JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND c.contype='f' AND NOT c.condeferrable AND c.conparentid=0`);
    for (const fk of foreignKeys)
      await q.query(`ALTER TABLE ${fk.tab} ALTER CONSTRAINT "${fk.conname}" DEFERRABLE INITIALLY IMMEDIATE`);
    await q.query(`CREATE FUNCTION public.tenant_copy_active(t uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path=pg_catalog,public AS $$ SELECT EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND lifecycle='copying') $$;
      REVOKE ALL ON FUNCTION public.tenant_copy_active(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.tenant_copy_active(uuid) TO identitybox_app;`);
    const triggers = await q.query(`SELECT pg_get_triggerdef(g.oid) AS definition,t.relname,
      EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=t.oid AND a.attname='tenant_id') AS scoped
      FROM pg_trigger g JOIN pg_class t ON t.oid=g.tgrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND t.relkind IN ('r','p') AND NOT g.tgisinternal AND (g.tgtype&1)=1 AND NOT t.relispartition`);
    for (const trigger of triggers) {
      if (!trigger.scoped && trigger.relname !== 'tenants') continue;
      if (trigger.definition.includes('tenants_identity_type')) continue;
      // Existing row triggers have no WHEN clause. Fail closed if that assumption changes.
      if (/ WHEN /i.test(trigger.definition)) throw new Error('Review conditional trigger for tenant copying');
      const definition = trigger.definition.replace('CREATE TRIGGER', 'CREATE OR REPLACE TRIGGER');
      if (definition.startsWith('CREATE CONSTRAINT TRIGGER')) {
        // Constraint triggers cannot use CREATE OR REPLACE.
        const name = /^CREATE CONSTRAINT TRIGGER (\S+)/.exec(definition)![1];
        await q.query(`DROP TRIGGER ${name} ON public."${trigger.relname}"`);
      }
      await q.query(definition.replace(' EXECUTE FUNCTION', ` WHEN (NOT public.tenant_copy_active(nullif(current_setting('app.copy_destination',true),'')::uuid)) EXECUTE FUNCTION`));
    }
    await q.query(`CREATE OR REPLACE TRIGGER tenants_identity_type AFTER INSERT ON public.tenants FOR EACH ROW WHEN (NEW.lifecycle<>'copying') EXECUTE FUNCTION public.seed_identity_type()`);
    // Statement history triggers have transition tables and cannot use WHEN.
    const [inventory] = await q.query("SELECT pg_get_functiondef('public.capture_inventory_changes()'::regprocedure) AS definition");
    await q.query(inventory.definition.replace(/BEGIN/i, `BEGIN
      IF public.tenant_copy_active(nullif(current_setting('app.copy_destination',true),'')::uuid) THEN RETURN NULL; END IF;`));
    await q.query(`
      CREATE FUNCTION public.request_tenant_fork(t uuid,u uuid,n text,k uuid) RETURNS uuid
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE job uuid;
      BEGIN
        PERFORM public.assert_fork_schema();
        IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid OR NOT public.platform_is_admin(t,u)
          OR NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND lifecycle='ready') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended(u::text,0));
        IF EXISTS(SELECT 1 FROM public.tenant_forks WHERE creator_id=u AND idempotency_key=k AND (tenant_id<>t OR name<>n)) THEN RAISE EXCEPTION 'Idempotency key belongs to another request' USING ERRCODE='23514',CONSTRAINT='fork_idempotency'; END IF;
        SELECT id INTO job FROM public.tenant_forks WHERE creator_id=u AND idempotency_key=k;
        IF job IS NOT NULL THEN RETURN job; END IF;
        IF (SELECT count(*) FROM public.tenant_forks WHERE creator_id=u AND status IN ('queued','running'))>=1 THEN RAISE EXCEPTION 'A fork is already being created' USING ERRCODE='23514',CONSTRAINT='fork_busy'; END IF;
        INSERT INTO public.tenant_forks(tenant_id,creator_id,name,idempotency_key) VALUES(t,u,n,k) RETURNING id INTO job;
        INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action) VALUES(t,u::text,'fork.requested');
        RETURN job;
      END $$;
      REVOKE ALL ON FUNCTION public.request_tenant_fork(uuid,uuid,text,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.request_tenant_fork(uuid,uuid,text,uuid) TO identitybox_app;
    `);

    await q.query('ALTER TABLE public.object_history ADD COLUMN inherited boolean NOT NULL DEFAULT false');
    const executionTables = ['provisioning_operations','aggregation_tasks','aggregation_runs','identity_refresh_tasks','duty_scans','scim_operations','certification_campaigns','certification_items','access_requests','access_request_items','access_approvals','access_notifications'];
    await q.query(`CREATE FUNCTION public.protect_inherited_fork_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.inherited AND NOT public.tenant_copy_active(OLD.tenant_id) THEN
          RAISE EXCEPTION 'Inherited fork evidence cannot be resumed or modified; create new work in this tenant'
            USING ERRCODE='23514',CONSTRAINT='inherited_fork_evidence';
        END IF;
        RETURN coalesce(NEW,OLD);
      END $$;
      REVOKE ALL ON FUNCTION public.protect_inherited_fork_evidence() FROM PUBLIC;`);
    for (const table of executionTables) {
      await q.query(`ALTER TABLE public."${table}" ADD COLUMN inherited boolean NOT NULL DEFAULT false;
        CREATE TRIGGER inherited_fork_evidence BEFORE UPDATE OR DELETE ON public."${table}" FOR EACH ROW EXECUTE FUNCTION public.protect_inherited_fork_evidence();`);
    }

    await q.query(`CREATE OR REPLACE FUNCTION public.due_provisioning_tenants() RETURNS TABLE(tenant_id uuid)
      LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      SELECT tenant_id FROM public.provisioning_operations WHERE NOT inherited AND (
        (status IN ('queued','failed') AND attempts<8 AND next_attempt_at<=now()) OR status='running'
        OR (fulfillment='awaiting_verification' AND next_attempt_at<=now()))
      GROUP BY tenant_id ORDER BY min(next_attempt_at),tenant_id LIMIT 20 $$;`);
    await q.query(`
      ALTER TABLE public.users ADD COLUMN fork_login_allowed boolean NOT NULL DEFAULT true;
      CREATE OR REPLACE FUNCTION public.platform_user_enabled(t uuid,u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT EXISTS(SELECT 1 FROM public.users x JOIN public.identities i ON i.tenant_id=x.tenant_id AND i.id=x.identity_id
          WHERE x.tenant_id=t AND x.id=u AND x.enabled AND x.fork_login_allowed AND i.status='active'
          AND EXISTS(SELECT 1 FROM public.platform_memberships m JOIN public.authorizations a ON a.tenant_id=m.tenant_id AND a.id=m.permission_id
            WHERE m.tenant_id=x.tenant_id AND m.user_id=x.id AND a.status='active'))
      $$;
      CREATE FUNCTION public.guard_fork_login() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS(SELECT 1 FROM public.tenants WHERE id=NEW.tenant_id AND source_tenant_id IS NOT NULL AND mode<>'production') THEN NEW.fork_login_allowed:=false; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER users_fork_login BEFORE INSERT ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_fork_login();
      REVOKE ALL ON FUNCTION public.guard_fork_login() FROM PUBLIC;
      CREATE FUNCTION public.grant_fork_login(t uuid,actor uuid,person uuid) RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE login_user uuid; address text; manager uuid;
      BEGIN
        IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid OR NOT public.platform_is_admin(t,actor)
          OR NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND source_tenant_id IS NOT NULL AND lifecycle='ready') THEN RAISE EXCEPTION 'Fork administrator required' USING ERRCODE='42501'; END IF;
        SELECT id,email INTO login_user,address FROM public.users WHERE tenant_id=t AND identity_id=person;
        IF login_user IS NULL OR address IS NULL THEN RAISE EXCEPTION 'Provision a login account with an email address first' USING ERRCODE='23514',CONSTRAINT='fork_login_access'; END IF;
        UPDATE public.users SET enabled=true,fork_login_allowed=true WHERE tenant_id=t AND id=login_user;
        IF NOT public.platform_user_enabled(t,login_user) THEN RAISE EXCEPTION 'Provision platform login access for an active identity first' USING ERRCODE='23514',CONSTRAINT='fork_login_access'; END IF;
        INSERT INTO public.tenant_managers(email) VALUES(lower(address)) ON CONFLICT(email) DO NOTHING;
        SELECT id INTO manager FROM public.tenant_managers WHERE email=lower(address);
        INSERT INTO public.managed_tenants(manager_id,tenant_id,user_id) VALUES(manager,t,login_user) ON CONFLICT(manager_id,tenant_id) DO UPDATE SET user_id=EXCLUDED.user_id;
        INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action) VALUES(t,actor::text,'login.granted:'||login_user::text);
      END $$;
      REVOKE ALL ON FUNCTION public.grant_fork_login(uuid,uuid,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.grant_fork_login(uuid,uuid,uuid) TO identitybox_app;
    `);

    const statements: string[] = [];
    for (const table of forkCopyTables) {
      const columns = await q.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
        FROM pg_attribute a WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`, [`public.${table}`]);
      const values = columns.map((c: {name: string; type: string}) => {
        const col = `s."${c.name}"`;
        if (c.name === 'inherited') return 'true';
        if (c.name === 'tenant_id') return 'job.destination_id';
        if (c.name === 'entity_id' && ['object_history','history_objects','history_subjects'].includes(table)) return `CASE WHEN s.entity_type='tenants' THEN job.destination_id ELSE public.fork_uuid(job.destination_id,${col}) END`;
        if (c.type === 'uuid') return `public.fork_uuid(job.destination_id,${col})`;
        if (c.type === 'uuid[]') return `ARRAY(SELECT public.fork_uuid(job.destination_id,x) FROM unnest(${col}) x)`;
        if (table === 'identity_providers' && c.name === 'secret_ciphertext') return 'NULL';
        if (table === 'identity_providers' && ['enabled','allow_signup'].includes(c.name)) return 'false';
        if (table === 'applications' && c.name === 'status') return `CASE WHEN (s.connector_type NOT IN ('csv','platform') OR s.connector_config->'provisioning' IS NOT NULL) THEN 'inactive' ELSE ${col} END`;
        if (table === 'users' && c.name === 'fork_login_allowed') return 'false';
        if (table === 'users' && c.name === 'enabled') return 'false';
        if (table === 'scheduled_tasks' && c.name === 'enabled') return 'false';
        if (table === 'access_notifications' && c.name === 'email_status') return `CASE WHEN ${col}='pending' THEN 'failed' ELSE ${col} END`;
        if (c.name === 'status' && ['provisioning_operations','aggregation_tasks','identity_refresh_tasks','aggregation_runs','scim_operations'].includes(table))
          return `CASE WHEN ${col} IN ('queued','running') THEN 'failed' ELSE ${col} END`;
        if (table === 'certification_campaigns' && c.name === 'status') return `CASE WHEN ${col}='active' THEN 'closed' ELSE ${col} END`;
        if (table === 'certification_campaigns' && c.name === 'close_comment') return `CASE WHEN s.status='active' THEN 'Inherited campaign; not resumed in fork' ELSE ${col} END`;
        if (table === 'duty_scans' && c.name === 'next_attempt_at') return `'infinity'::timestamptz`;
        if (table === 'provisioning_operations' && c.name === 'fulfillment') return `CASE WHEN s.status IN ('queued','running') THEN 'failed' ELSE ${col} END`;
        if (c.name === 'error' && ['provisioning_operations','aggregation_tasks','identity_refresh_tasks','aggregation_runs','scim_operations'].includes(table))
          return `CASE WHEN s.status IN ('queued','running') THEN 'Inherited work; not resumed in fork' ELSE ${col} END`;
        if (table === 'applications' && c.name === 'connector_config') return `public.fork_json(job.destination_id,${col})`;
        if (table === 'authorizations' && c.name === 'external_id') return `CASE WHEN ${col} ~ '^workgroup:[0-9a-f-]{36}$' AND EXISTS(SELECT 1 FROM public.applications a WHERE a.id=s.application_id AND a.connector_type='platform') THEN 'workgroup:'||public.fork_uuid(job.destination_id,substring(${col} from 11)::uuid)::text ELSE ${col} END`;
        if (table === 'accounts' && c.name === 'external_id') return `CASE WHEN EXISTS(SELECT 1 FROM public.applications a WHERE a.id=s.application_id AND a.connector_type='platform') THEN public.fork_uuid(job.destination_id,${col}::uuid)::text ELSE ${col} END`;
        if (c.type === 'jsonb') return c.name==='attributes' ? col : `public.fork_json(job.destination_id,${col})`;
        if (['actor','requested_by','attested_by','source'].includes(c.name)) return `CASE WHEN ${col} ~* '^[0-9a-f-]{36}$' THEN public.fork_uuid(job.destination_id,${col}::uuid)::text ELSE ${col} END`;
        return col;
      });
      statements.push(`INSERT INTO public."${table}" (${columns.map((c: {name:string})=>`"${c.name}"`).join(',')}) SELECT ${values.join(',')} FROM public."${table}" s WHERE s.tenant_id=job.tenant_id;`);
    }
    await q.query(`CREATE FUNCTION public.claim_tenant_fork() RETURNS TABLE(id uuid,token uuid)
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE job uuid; lease uuid:=gen_random_uuid();
      BEGIN
        SELECT f.id INTO job FROM public.tenant_forks f WHERE f.status='queued' OR (f.status='running' AND f.lease_until<now()) ORDER BY f.created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
        IF job IS NULL THEN RETURN; END IF;
        UPDATE public.tenant_forks SET status='running',lease_token=lease,lease_until=now()+interval '10 minutes' WHERE tenant_forks.id=job;
        RETURN QUERY SELECT job,lease;
      END $$;
      REVOKE ALL ON FUNCTION public.claim_tenant_fork() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.claim_tenant_fork() TO identitybox_app;
      CREATE FUNCTION public.copy_tenant_fork(p_id uuid,p_token uuid) RETURNS uuid
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE job public.tenant_forks%ROWTYPE; owner_id uuid; person uuid; app uuid; owner_email text;
      BEGIN
        SELECT * INTO job FROM public.tenant_forks WHERE id=p_id AND status='running' AND lease_token=p_token FOR UPDATE;
        IF NOT FOUND THEN RETURN NULL; END IF;
        BEGIN
          PERFORM public.assert_fork_schema();
          PERFORM set_config('app.tenant_id',job.tenant_id::text,true);
          IF job.manager_id IS NULL AND NOT public.platform_is_admin(job.tenant_id,job.creator_id) THEN RAISE EXCEPTION 'Source administrator access was revoked'; END IF;
          IF job.manager_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=job.tenant_id AND mode='demo' AND lifecycle='ready') THEN RAISE EXCEPTION 'Demo is no longer public'; END IF;
          UPDATE public.tenant_forks SET status='running' WHERE id=job.id;
          PERFORM set_config('app.copy_destination',job.destination_id::text,true);
          INSERT INTO public.tenants(id,name,mode,lifecycle,source_tenant_id,snapshot_at)
            VALUES(job.destination_id,job.name,'sandbox','copying',job.tenant_id,transaction_timestamp());
          PERFORM set_config('app.copy_destination',job.destination_id::text,true);
          DELETE FROM public.history_subjects WHERE tenant_id=job.destination_id;
          DELETE FROM public.history_objects WHERE tenant_id=job.destination_id;
          DELETE FROM public.object_history WHERE tenant_id=job.destination_id;
          DELETE FROM public.history_change_sets WHERE tenant_id=job.destination_id;
          SET CONSTRAINTS ALL DEFERRED;
          ${statements.join('\n')}
          PERFORM set_config('app.tenant_id',job.destination_id::text,true);
          IF job.manager_id IS NULL THEN
            owner_id:=public.fork_uuid(job.destination_id,job.creator_id);
            UPDATE public.users SET enabled=true,fork_login_allowed=true WHERE tenant_id=job.destination_id AND id=owner_id;
            SELECT u.email INTO owner_email FROM public.users u WHERE u.tenant_id=job.destination_id AND u.id=owner_id;
            INSERT INTO public.tenant_managers(email) VALUES(lower(owner_email)) ON CONFLICT(email) DO NOTHING;
            SELECT id INTO job.manager_id FROM public.tenant_managers WHERE tenant_managers.email=lower(owner_email);
          ELSE
            SELECT m.email INTO owner_email FROM public.tenant_managers m WHERE m.id=job.manager_id;
            SELECT id,identity_id INTO owner_id,person FROM public.users u WHERE u.tenant_id=job.destination_id AND lower(u.email)=lower(owner_email);
            IF owner_id IS NULL THEN
              INSERT INTO public.identities(tenant_id,display_name,email) VALUES(job.destination_id,owner_email,owner_email) RETURNING id INTO person;
              INSERT INTO public.users(tenant_id,email,identity_id) VALUES(job.destination_id,owner_email,person) RETURNING id INTO owner_id;
              SELECT id INTO app FROM public.applications WHERE tenant_id=job.destination_id AND connector_type='platform';
              INSERT INTO public.accounts(tenant_id,application_id,identity_id,external_id,username,status) VALUES(job.destination_id,app,person,owner_id::text,owner_email,'active');
            END IF;
            UPDATE public.users SET enabled=true,fork_login_allowed=true WHERE tenant_id=job.destination_id AND id=owner_id;
            UPDATE public.identities SET status='active' WHERE tenant_id=job.destination_id AND id=person;
            INSERT INTO public.platform_memberships(tenant_id,user_id,permission_id)
              SELECT job.destination_id,owner_id,p.id FROM public.platform_permissions p WHERE p.tenant_id=job.destination_id AND p.capability IN ('platform.admin','platform.login') ON CONFLICT DO NOTHING;
            INSERT INTO public.authorization_assignments(tenant_id,identity_id,authorization_id,source,reason)
              SELECT job.destination_id,person,p.id,'fork-bootstrap','Private demo fork owner' FROM public.platform_permissions p WHERE p.tenant_id=job.destination_id AND p.capability IN ('platform.admin','platform.login') ON CONFLICT DO NOTHING;
          END IF;
          INSERT INTO public.managed_tenants(manager_id,tenant_id,user_id) VALUES(job.manager_id,job.destination_id,owner_id);
          IF NOT public.platform_is_admin(job.destination_id,owner_id) THEN RAISE EXCEPTION 'Copied administrator is invalid'; END IF;
          UPDATE public.tenants SET lifecycle='ready' WHERE id=job.destination_id;
          INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action) VALUES(job.destination_id,owner_id::text,'fork.completed');
          SET CONSTRAINTS ALL IMMEDIATE;
          UPDATE public.tenant_forks SET status='ready',manager_id=job.manager_id,destination_user_id=owner_id,finished_at=now() WHERE id=job.id;
        EXCEPTION WHEN OTHERS THEN
          UPDATE public.tenant_forks SET status='failed',error='Copy failed ('||SQLSTATE||'); no destination was published. Consult server diagnostics',finished_at=now() WHERE id=job.id;
          RAISE WARNING 'Tenant fork % failed [%]: %',job.id,SQLSTATE,SQLERRM;
        END;
        RETURN job.id;
      END $$;
      REVOKE ALL ON FUNCTION public.copy_tenant_fork(uuid,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.copy_tenant_fork(uuid,uuid) TO identitybox_app;
    `);

    await q.query(`
      CREATE FUNCTION public.change_tenant_mode(t uuid,u uuid,target text) RETURNS text
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE current_mode text;
      BEGIN
        IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid OR NOT public.platform_is_admin(t,u) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
        SELECT mode INTO current_mode FROM public.tenants WHERE id=t AND lifecycle='ready' FOR UPDATE;
        IF target='production' AND current_mode='sandbox' AND EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND source_tenant_id IS NOT NULL) THEN
          UPDATE public.applications SET status='inactive' WHERE tenant_id=t AND (connector_type NOT IN ('csv','platform') OR connector_config->'provisioning' IS NOT NULL);
          UPDATE public.scheduled_tasks SET enabled=false WHERE tenant_id=t;
          UPDATE public.identity_providers SET enabled=false WHERE tenant_id=t;
          UPDATE public.tenants SET mode='production',promoted_at=now() WHERE id=t;
        ELSIF target='demo' AND current_mode IN ('production','sandbox') THEN
          IF EXISTS(SELECT 1 FROM public.applications WHERE tenant_id=t AND (connector_type NOT IN ('csv','platform') OR connector_config->'provisioning' IS NOT NULL))
            OR EXISTS(SELECT 1 FROM public.application_secrets WHERE tenant_id=t)
            OR EXISTS(SELECT 1 FROM public.identity_providers WHERE tenant_id=t)
            OR EXISTS(SELECT 1 FROM public.oauth_clients WHERE tenant_id=t) THEN
            RAISE EXCEPTION 'Public demos must use local data without external integrations or credentials' USING ERRCODE='23514',CONSTRAINT='demo_local_only';
          END IF;
          INSERT INTO public.tenant_managers(email) SELECT lower(email) FROM public.users WHERE tenant_id=t AND id=u ON CONFLICT(email) DO NOTHING;
          INSERT INTO public.managed_tenants(manager_id,tenant_id,user_id) SELECT m.id,t,u FROM public.tenant_managers m JOIN public.users x ON lower(x.email)=m.email WHERE x.tenant_id=t AND x.id=u ON CONFLICT DO NOTHING;
          UPDATE public.scheduled_tasks SET enabled=false WHERE tenant_id=t;
          UPDATE public.tenants SET mode='demo' WHERE id=t;
        ELSIF target='sandbox' AND current_mode='demo' THEN
          UPDATE public.tenants SET mode='sandbox' WHERE id=t;
        ELSE RAISE EXCEPTION 'Invalid tenant mode transition' USING ERRCODE='23514',CONSTRAINT='tenant_mode_transition'; END IF;
        INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action) VALUES(t,u::text,'mode.'||target);
        RETURN target;
      END $$;
      REVOKE ALL ON FUNCTION public.change_tenant_mode(uuid,uuid,text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.change_tenant_mode(uuid,uuid,text) TO identitybox_app;
      CREATE FUNCTION public.public_demo(t uuid) RETURNS TABLE(id uuid,name varchar,mode text)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        SELECT id,name,mode FROM public.tenants WHERE id=t AND mode='demo' AND lifecycle='ready'
      $$;
      REVOKE ALL ON FUNCTION public.public_demo(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.public_demo(uuid) TO identitybox_app;
    `);

    await q.query(`
      ALTER FUNCTION public.platform_is_admin(uuid,uuid) RENAME TO platform_account_is_admin;
      CREATE FUNCTION public.platform_is_admin(t uuid,u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT public.platform_account_is_admin(t,u) OR (
          u='00000000-0000-0000-0000-000000000000'::uuid
          AND current_setting('app.actor',true)='demo:anonymous'
          AND t=nullif(current_setting('app.tenant_id',true),'')::uuid
          AND EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND mode='demo' AND lifecycle='ready'))
      $$;
      REVOKE ALL ON FUNCTION public.platform_is_admin(uuid,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.platform_is_admin(uuid,uuid) TO identitybox_app;
      CREATE FUNCTION public.request_demo_fork(t uuid,h text,n text,k uuid) RETURNS uuid
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE owner uuid; job uuid;
      BEGIN
        PERFORM public.assert_fork_schema();
        SELECT manager_id INTO owner FROM public.manager_tokens WHERE hash=h AND kind='session' AND expires_at>now();
        IF owner IS NULL OR NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND mode='demo' AND lifecycle='ready') THEN RAISE EXCEPTION 'Public demo and manager login required' USING ERRCODE='42501'; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
        IF EXISTS(SELECT 1 FROM public.tenant_forks WHERE creator_id=owner AND idempotency_key=k AND (tenant_id<>t OR name<>n)) THEN RAISE EXCEPTION 'Idempotency key belongs to another request' USING ERRCODE='23514',CONSTRAINT='fork_idempotency'; END IF;
        SELECT id INTO job FROM public.tenant_forks WHERE creator_id=owner AND idempotency_key=k;
        IF job IS NOT NULL THEN RETURN job; END IF;
        IF EXISTS(SELECT 1 FROM public.tenant_forks WHERE creator_id=owner AND status IN ('queued','running')) THEN RAISE EXCEPTION 'A fork is already being created' USING ERRCODE='23514',CONSTRAINT='fork_busy'; END IF;
        INSERT INTO public.tenant_forks(tenant_id,creator_id,manager_id,name,idempotency_key) VALUES(t,owner,owner,n,k) RETURNING id INTO job;
        RETURN job;
      END $$;
      CREATE FUNCTION public.manager_forks(h text) RETURNS TABLE(id uuid,name varchar,status text,error text,tenant_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        SELECT f.id,f.name,f.status,f.error,f.destination_id FROM public.tenant_forks f
          JOIN public.manager_tokens m ON m.manager_id=f.manager_id
          WHERE m.hash=h AND m.kind='session' AND m.expires_at>now() ORDER BY f.created_at DESC LIMIT 25
      $$;
      REVOKE ALL ON FUNCTION public.request_demo_fork(uuid,text,text,uuid) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.manager_forks(text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.request_demo_fork(uuid,text,text,uuid),public.manager_forks(text) TO identitybox_app;
    `);

    await q.query(`
      CREATE FUNCTION public.request_fork_deletion(t uuid,u uuid,confirmation text) RETURNS boolean
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      BEGIN
        IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid OR NOT public.platform_is_admin(t,u) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
        UPDATE public.tenants SET lifecycle='deleting' WHERE id=t AND lifecycle='ready' AND source_tenant_id IS NOT NULL AND name=confirmation;
        IF NOT FOUND THEN RAISE EXCEPTION 'Confirm the fork tenant name' USING ERRCODE='23514',CONSTRAINT='fork_confirmation'; END IF;
        DELETE FROM public.auth_tokens WHERE tenant_id=t;
        UPDATE public.scheduled_tasks SET enabled=false WHERE tenant_id=t;
        INSERT INTO public.tenant_lifecycle_events(tenant_id,actor,action) VALUES(t,u::text,'deletion.requested');
        RETURN true;
      END $$;
      CREATE OR REPLACE FUNCTION public.tenant_copy_active(t uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path=pg_catalog,public AS $$ SELECT EXISTS(SELECT 1 FROM public.tenants WHERE id=t AND lifecycle IN ('copying','deleting')) $$;
      CREATE FUNCTION public.purge_next_tenant_fork() RETURNS uuid
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      DECLARE t uuid; tab text; tables text[]; remaining text[]; removed boolean;
      BEGIN
        SELECT id INTO t FROM public.tenants WHERE lifecycle='deleting' AND source_tenant_id IS NOT NULL LIMIT 1 FOR UPDATE SKIP LOCKED;
        IF t IS NULL THEN RETURN NULL; END IF;
        PERFORM set_config('app.tenant_id',t::text,true);
        PERFORM set_config('app.copy_destination',t::text,true);
        SET CONSTRAINTS ALL DEFERRED;
        tables:=ARRAY[${[...forkCopyTables,...Object.keys(forkExcludedTables)].map(t=>`'${t}'`).join(',')}];
        LOOP
          remaining:='{}'; removed:=false;
          FOREACH tab IN ARRAY tables LOOP
            BEGIN
              EXECUTE format('DELETE FROM public.%I WHERE tenant_id=$1',tab) USING t;
              removed:=true;
            EXCEPTION WHEN foreign_key_violation THEN remaining:=array_append(remaining,tab);
            END;
          END LOOP;
          EXIT WHEN cardinality(remaining)=0;
          IF NOT removed THEN RAISE EXCEPTION 'Tenant purge has unresolved dependencies'; END IF;
          tables:=remaining;
        END LOOP;
        -- Keep independent descendant forks and only remove this tenant's ownership of jobs.
        UPDATE public.tenant_forks SET status='deleted' WHERE destination_id=t;
        DELETE FROM public.tenant_forks WHERE tenant_id=t AND destination_id NOT IN (SELECT id FROM public.tenants);
        DELETE FROM public.tenants WHERE id=t;
        SET CONSTRAINTS ALL IMMEDIATE;
        RETURN t;
      END $$;
      REVOKE ALL ON FUNCTION public.request_fork_deletion(uuid,uuid,text),public.purge_next_tenant_fork() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.request_fork_deletion(uuid,uuid,text),public.purge_next_tenant_fork() TO identitybox_app;
    `);

    const schemaSql = `SELECT md5(string_agg(t.relname||':'||a.attname||':'||format_type(a.atttypid,a.atttypmod),',' ORDER BY t.relname,a.attnum)) AS signature
      FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid
      WHERE n.nspname='public' AND t.relkind IN ('r','p') AND NOT t.relispartition AND a.attnum>0 AND NOT a.attisdropped
      AND (t.relname='tenants' OR EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=t.oid AND x.attname='tenant_id'))`;
    const [{signature}] = await q.query(schemaSql);
    const tables = await q.query(`SELECT t.relname FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND t.relkind IN ('r','p') AND NOT t.relispartition
      AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=t.oid AND a.attname='tenant_id')`);
    for (const {relname} of tables)
      if (!(forkCopyTables as readonly string[]).includes(relname) && !Object.hasOwn(forkExcludedTables,relname))
        throw new Error('Missing tenant fork copy policy: '+relname);
    await q.query(`CREATE FUNCTION public.assert_fork_schema() RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
      DECLARE actual text;
      BEGIN
        SELECT signature INTO actual FROM (${schemaSql}) s;
        IF actual IS DISTINCT FROM '${signature}' THEN RAISE EXCEPTION 'Tenant fork schema requires migration review' USING ERRCODE='23514',CONSTRAINT='fork_schema_review'; END IF;
      END $$;
      REVOKE ALL ON FUNCTION public.assert_fork_schema() FROM PUBLIC;`);

  }
  async down(): Promise<void> {
    throw new Error('Tenant lifecycle rollback requires an explicit data migration');
  }
}
