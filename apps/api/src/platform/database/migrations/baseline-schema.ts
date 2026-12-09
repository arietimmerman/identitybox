/** Fresh-install schema. Keep system bootstrap here and demo data in the tenant module. */
export const baselineSchema = String.raw`
SET LOCAL check_function_bodies = false;
CREATE SEQUENCE public.audit_events_sequence_seq AS bigint;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';

CREATE FUNCTION public.account_last_observed(t uuid, a uuid, fallback_time timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public'
    AS $$
        SELECT greatest(fallback_time,(SELECT observed_at FROM account_observations WHERE tenant_id=t AND account_id=a))
      $$;

CREATE FUNCTION public.audit_aggregation_task() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE b jsonb; a jsonb; r jsonb;
      BEGIN
        IF TG_OP<>'INSERT' THEN b:=to_jsonb(OLD)-'csv'; END IF;
        IF TG_OP<>'DELETE' THEN a:=to_jsonb(NEW)-'csv'; END IF;
        r:=coalesce(a,b);
        INSERT INTO public.audit_events(tenant_id,entity_type,entity_id,operation,before_data,after_data,actor,request_id,impersonator_user_id)
        VALUES((r->>'tenant_id')::uuid,'aggregation_tasks',(r->>'id')::uuid,TG_OP,b,a,
          coalesce(nullif(current_setting('app.actor',true),''),session_user),nullif(current_setting('app.request_id',true),''),nullif(current_setting('app.impersonator_id',true),'')::uuid);
        RETURN coalesce(NEW,OLD);
      END; $$;

CREATE FUNCTION public.audit_application_secret() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE before_row jsonb; after_row jsonb; row_data jsonb;
      BEGIN
        IF TG_OP <> 'INSERT' THEN before_row := to_jsonb(OLD) - 'ciphertext'; END IF;
        IF TG_OP <> 'DELETE' THEN after_row := to_jsonb(NEW) - 'ciphertext'; END IF;
        row_data := coalesce(after_row,before_row);
        INSERT INTO public.audit_events(tenant_id,entity_type,entity_id,operation,before_data,after_data,actor,request_id)
        VALUES((row_data->>'tenant_id')::uuid,'application_secrets',(row_data->>'id')::uuid,TG_OP,before_row,after_row,
          coalesce(nullif(current_setting('app.actor',true),''),session_user),nullif(current_setting('app.request_id',true),''));
        RETURN coalesce(NEW,OLD);
      END; $$;

CREATE FUNCTION public.audit_identity_provider() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE before_row jsonb; after_row jsonb; row_data jsonb;
      BEGIN
        IF TG_OP <> 'INSERT' THEN before_row := to_jsonb(OLD) - 'secret_ciphertext'; END IF;
        IF TG_OP <> 'DELETE' THEN after_row := to_jsonb(NEW) - 'secret_ciphertext'; END IF;
        row_data := coalesce(after_row, before_row);
        INSERT INTO public.audit_events (tenant_id, entity_type, entity_id, operation, before_data, after_data, actor, request_id)
        VALUES ((row_data->>'tenant_id')::uuid, 'identity_providers', (row_data->>'id')::uuid, TG_OP, before_row, after_row,
          coalesce(nullif(current_setting('app.actor', true), ''), session_user), nullif(current_setting('app.request_id', true), ''));
        RETURN coalesce(NEW, OLD);
      END; $$;

CREATE FUNCTION public.audit_oauth_client() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      BEGIN
        INSERT INTO public.audit_events(tenant_id,actor,entity_type,entity_id,operation,before_data,after_data,request_id)
        VALUES(NEW.tenant_id,current_setting('app.actor',true),'oauth_clients',NEW.id,TG_OP,
          CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD)-'secret_hash' ELSE NULL END,(to_jsonb(NEW)-'secret_hash') || jsonb_build_object('credential_version',NEW.credential_version),nullif(current_setting('app.request_id',true),''));
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.canonical_provisioning_policy(p jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$ SELECT coalesce(
        jsonb_typeof(p)='object'
        AND p ?& ARRAY['defaultAccountType','accountPolicies','lifecyclePolicies','attributeSyncPolicies']
        AND p - ARRAY['defaultAccountType','accountPolicies','lifecyclePolicies','attributeSyncPolicies']='{}'::jsonb
        AND jsonb_typeof(p->'defaultAccountType')='string'
        AND p->>'defaultAccountType' ~ '^[a-z][a-z0-9_-]{0,63}$'
        AND jsonb_typeof(p->'accountPolicies')='array'
        AND jsonb_typeof(p->'lifecyclePolicies')='array'
        AND jsonb_typeof(p->'attributeSyncPolicies')='array',false) $_$;

CREATE FUNCTION public.capture_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE old_row jsonb; new_row jsonb; row_data jsonb;
      BEGIN
        IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
        IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
        row_data := coalesce(new_row, old_row);
        INSERT INTO public.audit_events (tenant_id, entity_type, entity_id, operation, before_data, after_data, actor, request_id)
        VALUES (
          CASE WHEN TG_TABLE_NAME = 'tenants' THEN (row_data->>'id')::uuid ELSE (row_data->>'tenant_id')::uuid END,
          TG_TABLE_NAME, (row_data->>'id')::uuid, TG_OP, old_row, new_row,
          coalesce(nullif(current_setting('app.actor', true), ''), session_user),
          nullif(current_setting('app.request_id', true), '')
        );
        RETURN coalesce(NEW, OLD);
      END; $$;

CREATE FUNCTION public.check_role_hierarchy() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF EXISTS (
          WITH RECURSIVE descendants(id) AS (
            SELECT NEW.included_role_id
            UNION
            SELECT r.included_role_id FROM role_inclusions r JOIN descendants d ON r.role_id = d.id
              WHERE r.tenant_id = NEW.tenant_id AND r.id <> NEW.id
          ) SELECT 1 FROM descendants WHERE id = NEW.role_id
        ) THEN
          RAISE EXCEPTION 'Role inclusion would create a cycle' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.check_role_identity_type() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE identity_kind text;
      BEGIN
        IF NEW.status='active' THEN
          SELECT kind INTO identity_kind FROM identities WHERE tenant_id=NEW.tenant_id AND id=NEW.identity_id;
          IF NOT role_accepts_identity_type(NEW.tenant_id,NEW.role_id,identity_kind) THEN
            RAISE EXCEPTION 'Role is not eligible for this identity type' USING ERRCODE='23514';
          END IF;
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.claim_due_scheduled_tasks() RETURNS TABLE(tenant_id uuid, id uuid, kind text, application_id uuid, identity_type text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
          WITH due AS (
            SELECT tenant_id,id FROM public.scheduled_tasks
            WHERE enabled AND next_run_at <= now()
            ORDER BY next_run_at LIMIT 20 FOR UPDATE SKIP LOCKED
          ), claimed AS (
            UPDATE public.scheduled_tasks task
            SET last_run_at=now(),next_run_at=now() + make_interval(mins => task.interval_minutes)
            FROM due WHERE task.tenant_id=due.tenant_id AND task.id=due.id
            RETURNING task.tenant_id,task.id,task.kind,task.application_id,task.identity_type
          ) SELECT tenant_id,id,kind,application_id,identity_type FROM claimed;
        $$;

CREATE FUNCTION public.claim_identity_refresh_batch() RETURNS TABLE(tenant_id uuid, id uuid, identity_type text, requested_by text, lease_token uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
          WITH due AS (
            SELECT task.tenant_id,task.id FROM public.identity_refresh_tasks task
            WHERE task.status='queued' OR (task.status='running' AND
              coalesce(task.lease_expires_at,task.updated_at + interval '5 minutes') <= clock_timestamp())
            ORDER BY task.updated_at,task.id LIMIT 1 FOR UPDATE SKIP LOCKED
          ), claimed AS (
            UPDATE public.identity_refresh_tasks task
            SET status='running',lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp() + interval '5 minutes'
            FROM due WHERE task.tenant_id=due.tenant_id AND task.id=due.id
            RETURNING task.tenant_id,task.id,task.identity_type,task.requested_by,task.lease_token
          ) SELECT * FROM claimed;
        $$;

CREATE FUNCTION public.development_tenants() RETURNS TABLE(id uuid, name character varying)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$SELECT id, name FROM public.tenants ORDER BY name$$;

CREATE FUNCTION public.due_access_notification_tenants() RETURNS TABLE(tenant_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
        SELECT n.tenant_id FROM public.access_notifications n
        WHERE n.email_status='pending' AND n.email_next_attempt_at<=now()
        GROUP BY n.tenant_id ORDER BY min(n.email_next_attempt_at),n.tenant_id LIMIT 20;
      $$;

CREATE FUNCTION public.due_aggregation_task_tenants() RETURNS TABLE(tenant_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
        SELECT tenant_id FROM (
          SELECT tenant_id,next_attempt_at AS due FROM public.aggregation_tasks WHERE
            (status IN ('queued','failed') AND attempts<3 AND next_attempt_at<=now()) OR (status='running' AND lease_until<=now())
          UNION ALL SELECT r.tenant_id,r.finished_at FROM public.aggregation_runs r WHERE r.status<>'running' AND EXISTS(SELECT 1 FROM public.aggregation_stage s WHERE s.tenant_id=r.tenant_id AND s.run_id=r.id)
        ) pending GROUP BY tenant_id ORDER BY min(due),tenant_id LIMIT 20;
      $$;

CREATE FUNCTION public.due_certification_tenants() RETURNS TABLE(tenant_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
        SELECT i.tenant_id FROM public.certification_items i
        JOIN public.certification_campaigns c ON c.tenant_id=i.tenant_id AND c.id=i.campaign_id
        WHERE c.status='active' AND i.decision IS NULL AND i.next_reminder_at<=now()
          AND EXISTS(SELECT 1 FROM public.identities r WHERE r.tenant_id=i.tenant_id
            AND r.id<>i.identity_id AND r.status='active'
            AND EXISTS(SELECT 1 FROM public.users u WHERE u.tenant_id=r.tenant_id AND u.identity_id=r.id
              AND public.platform_user_enabled(u.tenant_id,u.id))
            AND (r.id=i.reviewer_identity_id OR EXISTS(SELECT 1 FROM public.workgroup_members wm
              WHERE wm.tenant_id=i.tenant_id AND wm.workgroup_id=i.reviewer_workgroup_id AND wm.identity_id=r.id)))
        GROUP BY i.tenant_id ORDER BY min(i.next_reminder_at),i.tenant_id LIMIT 20;
      $$;

CREATE FUNCTION public.due_duty_scans() RETURNS TABLE(tenant_id uuid, id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
        SELECT tenant_id,id FROM public.duty_scans WHERE status<>'succeeded' AND next_attempt_at<=now() ORDER BY next_attempt_at,id LIMIT 20;
      $$;

CREATE FUNCTION public.due_governance_metric_tenants() RETURNS TABLE(tenant_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
          SELECT t.id FROM public.tenants t LEFT JOIN public.governance_metric_collection c ON c.tenant_id=t.id
          WHERE c.tenant_id IS NULL OR c.next_attempt_at<=now()
          ORDER BY c.next_attempt_at NULLS FIRST,t.id LIMIT 5;
        $$;

CREATE FUNCTION public.due_provisioning_tenants() RETURNS TABLE(tenant_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
          SELECT tenant_id FROM public.provisioning_operations
          WHERE (status IN ('queued','failed') AND attempts<8 AND next_attempt_at<=now())
             OR status='running'
             OR (fulfillment='awaiting_verification' AND next_attempt_at<=now())
          GROUP BY tenant_id ORDER BY min(next_attempt_at),tenant_id LIMIT 20;
        $$;

CREATE FUNCTION public.due_role_assignment_tasks() RETURNS TABLE(tenant_id uuid, role_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
          SELECT tenant_id,role_id FROM public.role_assignment_tasks
          WHERE next_attempt_at<=now() ORDER BY next_attempt_at,role_id LIMIT 20;
        $$;

CREATE FUNCTION public.end_impersonation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF OLD.impersonation_id IS NOT NULL THEN
          UPDATE impersonation_sessions SET ended_at=LEAST(now(),OLD.expires_at)
            WHERE tenant_id=OLD.tenant_id AND id=OLD.impersonation_id AND ended_at IS NULL;
        END IF;
        RETURN OLD;
      END; $$;

CREATE FUNCTION public.enqueue_identity_role_assignments() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP='UPDATE' THEN
          IF (to_jsonb(NEW)-'updated_at'-'version') IS NOT DISTINCT FROM (to_jsonb(OLD)-'updated_at'-'version') THEN RETURN NEW; END IF;
        END IF;
        INSERT INTO role_assignment_tasks(tenant_id,role_id)
          SELECT tenant_id,id FROM roles WHERE tenant_id=NEW.tenant_id AND assignment_rule IS NOT NULL
          ORDER BY id
        ON CONFLICT(tenant_id,role_id) DO UPDATE SET requested_at=now(),next_attempt_at=now(),attempts=0,last_error=NULL;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.enqueue_role_assignment() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP='UPDATE' THEN
          IF NEW.assignment_rule IS NOT DISTINCT FROM OLD.assignment_rule AND NEW.status=OLD.status THEN RETURN NEW; END IF;
          IF NEW.assignment_rule IS NULL AND OLD.assignment_rule IS NULL THEN RETURN NEW; END IF;
        ELSIF NEW.assignment_rule IS NULL THEN RETURN NEW;
        END IF;
        INSERT INTO role_assignment_tasks(tenant_id,role_id) VALUES(NEW.tenant_id,NEW.id)
        ON CONFLICT(tenant_id,role_id) DO UPDATE SET requested_at=now(),next_attempt_at=now(),attempts=0,last_error=NULL;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.ensure_platform_account_schema() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE fields jsonb; other_types jsonb;
      BEGIN
        IF NEW.connector_type <> 'platform' THEN RETURN NEW; END IF;
        SELECT coalesce(value->'attributes','[]'::jsonb) INTO fields
          FROM jsonb_array_elements(NEW.account_schema) WHERE value->>'accountType'='user';
        fields := coalesce(fields,'[]'::jsonb);
        SELECT fields || coalesce(jsonb_agg(d.value),'[]'::jsonb) INTO fields
          FROM jsonb_array_elements('[{"path":["externalId"],"label":"Login account ID","dataType":"string","multiValued":false},{"path":["username"],"label":"Login email","dataType":"string","multiValued":false},{"path":["status"],"label":"Account status","dataType":"string","multiValued":false},{"path":["attributes","identityId"],"label":"Governed identity ID","dataType":"string","multiValued":false},{"path":["attributes","platformEmail"],"label":"Login email","dataType":"string","multiValued":false}]'::jsonb) d
          WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(fields) f WHERE f.value->'path'=d.value->'path');
        SELECT coalesce(jsonb_agg(value),'[]'::jsonb) INTO other_types
          FROM jsonb_array_elements(NEW.account_schema) WHERE value->>'accountType'<>'user';
        NEW.account_schema := other_types || jsonb_build_array(jsonb_build_object('accountType','user','attributes',fields));
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.initialize_platform_application(t uuid, administrator uuid) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
      DECLARE app uuid; person uuid; permission uuid; r record; bootstrap_user record;
      BEGIN
        SELECT id INTO app FROM applications WHERE tenant_id=t AND connector_type='platform';
        IF app IS NOT NULL THEN RETURN app; END IF;
        INSERT INTO applications(tenant_id,name,description,connector_type,connector_config,provisioning_policy)
          VALUES(t,CASE WHEN EXISTS(SELECT 1 FROM applications WHERE tenant_id=t AND lower(name)='identitybox') THEN 'IdentityBox platform ('||t||')' ELSE 'IdentityBox' END,'Govern login accounts and IdentityBox permissions','platform','{}',
          '{"defaultAccountType":"user","accountPolicies":[{"accountType":"user","enabled":true}],"lifecyclePolicies":[],"attributeSyncPolicies":[]}') RETURNING id INTO app;
        IF NOT EXISTS(SELECT 1 FROM users WHERE tenant_id=t AND id=administrator) THEN
          RAISE EXCEPTION 'Initial platform administrator must be an explicit tenant login user';
        END IF;
        FOR bootstrap_user IN SELECT * FROM users WHERE tenant_id=t ORDER BY id LOOP
          person := bootstrap_user.identity_id;
          IF person IS NULL THEN
            INSERT INTO identities(tenant_id,display_name,email,kind,source,external_id)
              VALUES(t,bootstrap_user.email,bootstrap_user.email,'human','platform-login',bootstrap_user.id::text) RETURNING id INTO person;
          END IF;
          UPDATE users SET identity_id=person WHERE tenant_id=t AND id=bootstrap_user.id;
          INSERT INTO accounts(tenant_id,application_id,identity_id,external_id,username,status,last_observed_at)
            VALUES(t,app,person,bootstrap_user.id::text,bootstrap_user.email,'active',now());
        END LOOP;
        FOR r IN SELECT * FROM (VALUES ('platform.admin',NULL::text,'Platform administrator'),('platform.login',NULL::text,'Platform self-service access'),
          ('applications.read','applications','Read applications'),('identities.read','identities','Read identities'),
          ('roles.read','roles','Read roles'),('workgroups.read','workgroups','Read workgroups')) x(capability,resource,name) LOOP
          INSERT INTO authorizations(tenant_id,application_id,external_id,name,kind,privileged)
            VALUES(t,app,r.capability,r.name,'group',r.capability='platform.admin') RETURNING id INTO permission;
          INSERT INTO platform_permissions(id,tenant_id,capability,resource) VALUES(permission,t,r.capability,r.resource);
          IF r.capability IN ('platform.admin','platform.login') THEN
            INSERT INTO authorization_assignments(tenant_id,identity_id,authorization_id,source,reason)
              SELECT t,identity_id,permission,'platform-bootstrap','Initial platform login and administration access' FROM users WHERE tenant_id=t AND (id=administrator OR r.capability='platform.login');
            INSERT INTO platform_memberships(tenant_id,user_id,permission_id)
              SELECT t,id,permission FROM users WHERE tenant_id=t AND (id=administrator OR r.capability='platform.login');
          END IF;
        END LOOP;
        RETURN app;
      END; $$;

CREATE FUNCTION public.initialize_platform_workgroup_entitlements() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.connector_type<>'platform' THEN RETURN NEW; END IF;
        INSERT INTO authorizations(tenant_id,application_id,external_id,name,description,kind,attributes)
          SELECT NEW.tenant_id,NEW.id,'workgroup:'||w.id,'Workgroup: '||w.name,w.description,'group',
            jsonb_build_object('workgroupId',w.id) FROM workgroups w WHERE w.tenant_id=NEW.tenant_id;
        INSERT INTO platform_workgroup_entitlements(tenant_id,workgroup_id,authorization_id)
          SELECT w.tenant_id,w.id,a.id FROM workgroups w JOIN authorizations a
            ON a.tenant_id=w.tenant_id AND a.application_id=NEW.id AND a.external_id='workgroup:'||w.id AND a.kind='group'
          WHERE w.tenant_id=NEW.tenant_id;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.invalidate_platform_identity_sessions() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF OLD.status='active' AND NEW.status<>'active' THEN
          DELETE FROM auth_tokens WHERE tenant_id=NEW.tenant_id AND user_id IN (SELECT id FROM users WHERE tenant_id=NEW.tenant_id AND identity_id=NEW.id);
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.invalidate_platform_login_sessions() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.identity_id IS DISTINCT FROM OLD.identity_id OR NEW.email IS DISTINCT FROM OLD.email OR NOT NEW.enabled THEN
          DELETE FROM auth_tokens WHERE tenant_id=NEW.tenant_id AND user_id=NEW.id;
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.link_platform_login() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.identity_id IS DISTINCT FROM OLD.identity_id AND EXISTS(SELECT 1 FROM applications WHERE tenant_id=NEW.tenant_id AND id=NEW.application_id AND connector_type='platform') THEN
          UPDATE users SET identity_id=NEW.identity_id WHERE tenant_id=NEW.tenant_id AND id::text=NEW.external_id;
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.lock_platform_administration() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE permission uuid;
      BEGIN
        IF TG_TABLE_NAME='platform_memberships' THEN permission := coalesce(NEW.permission_id,OLD.permission_id); END IF;
        IF NOT platform_administration_affected(TG_TABLE_NAME,coalesce(NEW.tenant_id,OLD.tenant_id),coalesce(NEW.id,OLD.id),permission) THEN RETURN coalesce(NEW,OLD); END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('platform-admin:'||coalesce(NEW.tenant_id,OLD.tenant_id)::text,0));
        RETURN coalesce(NEW,OLD);
      END; $$;


CREATE FUNCTION public.manager_tenants(h text, n text DEFAULT NULL::text, page_offset integer DEFAULT 0) RETURNS TABLE(id uuid, name character varying, user_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE owner_id uuid; owner_email text; t uuid; u uuid;
      BEGIN
        SELECT m.id,m.email INTO owner_id,owner_email FROM public.tenant_managers m JOIN public.manager_tokens s ON s.manager_id=m.id WHERE s.hash=h AND s.kind='session' AND s.expires_at>now();
        IF owner_id IS NULL THEN RAISE EXCEPTION 'Invalid manager session' USING ERRCODE='28000'; END IF;
        IF n IS NOT NULL THEN
          IF length(trim(n)) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Invalid tenant name'; END IF;
          PERFORM set_config('app.actor','manager:'||owner_id,true);
          INSERT INTO public.tenants(name) VALUES(trim(n)) RETURNING tenants.id INTO t;
          PERFORM set_config('app.tenant_id',t::text,true);
          INSERT INTO public.users(tenant_id,email) VALUES(t,owner_email) RETURNING users.id INTO u;
          PERFORM public.initialize_platform_application(t,u);
          INSERT INTO public.managed_tenants VALUES(owner_id,t,u);
          RETURN QUERY SELECT t,trim(n)::varchar,u;
        ELSE
          RETURN QUERY SELECT x.id,x.name,m.user_id FROM public.managed_tenants m JOIN public.tenants x ON x.id=m.tenant_id WHERE m.manager_id=owner_id ORDER BY x.created_at DESC,x.id LIMIT 25 OFFSET greatest(0,page_offset);
        END IF;
      END $$;

CREATE FUNCTION public.onboard_identity_login(t uuid, person uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE subject record; app uuid; permission uuid; login_user uuid; account uuid;
      BEGIN
        IF t IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid THEN RAISE EXCEPTION 'Tenant context required'; END IF;
        SELECT i.* INTO subject FROM public.identities i JOIN public.applications a ON a.tenant_id=i.tenant_id AND a.id::text=i.source
          WHERE i.tenant_id=t AND i.id=person AND i.status='active' AND a.authoritative_source IS NOT NULL;
        IF subject.id IS NULL OR subject.email IS NULL OR length(trim(subject.email)) NOT BETWEEN 3 AND 254 OR position('@' in subject.email)=0 THEN RETURN; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':login:'||lower(trim(subject.email)),0));
        IF EXISTS(SELECT 1 FROM public.users WHERE tenant_id=t AND identity_id=person) THEN
          IF NOT EXISTS(SELECT 1 FROM public.users WHERE tenant_id=t AND identity_id IS DISTINCT FROM person AND lower(email)=lower(trim(subject.email))) THEN
            UPDATE public.users SET email=lower(trim(subject.email)) WHERE tenant_id=t AND identity_id=person AND email IS DISTINCT FROM lower(trim(subject.email));
          END IF;
          RETURN;
        END IF;
        IF EXISTS(SELECT 1 FROM public.users WHERE tenant_id=t AND lower(email)=lower(trim(subject.email))) THEN RETURN; END IF;
        SELECT a.id,p.id INTO app,permission FROM public.applications a JOIN public.authorizations p ON p.tenant_id=a.tenant_id AND p.application_id=a.id AND p.external_id='platform.login' AND p.status='active'
          WHERE a.tenant_id=t AND a.connector_type='platform';
        IF app IS NULL THEN RETURN; END IF;
        INSERT INTO public.users(tenant_id,email,identity_id) VALUES(t,lower(trim(subject.email)),person) RETURNING id INTO login_user;
        INSERT INTO public.accounts(tenant_id,application_id,identity_id,external_id,username,status,last_observed_at)
          VALUES(t,app,person,login_user::text,lower(trim(subject.email)),'active',now()) RETURNING id INTO account;
        INSERT INTO public.authorization_assignments(tenant_id,identity_id,authorization_id,source,reason)
          VALUES(t,person,permission,'authoritative-onboarding','Self-service login for an authoritative identity');
        INSERT INTO public.platform_memberships(tenant_id,user_id,permission_id) VALUES(t,login_user,permission);
        INSERT INTO public.account_authorizations(tenant_id,application_id,account_id,authorization_id,source) VALUES(t,app,account,permission,'platform');
        INSERT INTO public.provisioning_memberships(tenant_id,application_id,account_id,authorization_id) VALUES(t,app,account,permission);
      END $$;

CREATE FUNCTION public.platform_administration_affected(tab text, t uuid, record_id uuid, permission uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
        SELECT CASE WHEN tab='platform_memberships' THEN EXISTS(SELECT 1 FROM platform_permissions WHERE tenant_id=t AND id=permission AND capability='platform.admin')
        WHEN tab='authorizations' THEN EXISTS(SELECT 1 FROM platform_permissions WHERE tenant_id=t AND id=record_id AND capability='platform.admin')
        ELSE EXISTS(SELECT 1 FROM platform_memberships m JOIN platform_permissions p ON p.tenant_id=m.tenant_id AND p.id=m.permission_id
          JOIN users u ON u.tenant_id=m.tenant_id AND u.id=m.user_id
          WHERE m.tenant_id=t AND p.capability='platform.admin' AND
            ((tab='users' AND u.id=record_id) OR (tab='identities' AND u.identity_id=record_id))) END
      $$;

CREATE FUNCTION public.platform_entitlement_memberships(t uuid) RETURNS TABLE(tenant_id uuid, user_id uuid, authorization_id uuid)
    LANGUAGE sql STABLE
    AS $$
        SELECT m.tenant_id,m.user_id,m.permission_id FROM platform_memberships m WHERE m.tenant_id=t
        UNION ALL
        SELECT w.tenant_id,u.id,w.authorization_id FROM platform_workgroup_entitlements w
          JOIN workgroup_members m ON m.tenant_id=w.tenant_id AND m.workgroup_id=w.workgroup_id
          JOIN users u ON u.tenant_id=m.tenant_id AND u.identity_id=m.identity_id WHERE w.tenant_id=t
      $$;

CREATE FUNCTION public.platform_is_admin(t uuid, u uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
        SELECT platform_user_enabled(t,u) AND EXISTS(SELECT 1 FROM platform_memberships m
          JOIN platform_permissions p ON p.tenant_id=m.tenant_id AND p.id=m.permission_id
          JOIN authorizations a ON a.tenant_id=p.tenant_id AND a.id=p.id
          WHERE m.tenant_id=t AND m.user_id=u AND p.capability='platform.admin' AND a.status='active')
      $$;

CREATE FUNCTION public.platform_user_enabled(t uuid, u uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
        SELECT EXISTS(SELECT 1 FROM users x JOIN identities i ON i.tenant_id=x.tenant_id AND i.id=x.identity_id
          WHERE x.tenant_id=t AND x.id=u AND x.enabled AND i.status='active'
          AND EXISTS(SELECT 1 FROM platform_memberships m JOIN authorizations a ON a.tenant_id=m.tenant_id AND a.id=m.permission_id
            WHERE m.tenant_id=x.tenant_id AND m.user_id=x.id AND a.status='active'))
      $$;

CREATE FUNCTION public.preserve_platform_administrator() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE t uuid := coalesce(NEW.tenant_id,OLD.tenant_id); permission uuid;
      BEGIN
        IF TG_TABLE_NAME='platform_memberships' THEN permission := coalesce(NEW.permission_id,OLD.permission_id); END IF;
        IF NOT platform_administration_affected(TG_TABLE_NAME,t,coalesce(NEW.id,OLD.id),permission) THEN RETURN NULL; END IF;
        IF EXISTS(SELECT 1 FROM applications WHERE tenant_id=t AND connector_type='platform')
          AND NOT EXISTS(SELECT 1 FROM users WHERE tenant_id=t AND platform_is_admin(t,id)) THEN
          RAISE EXCEPTION 'At least one active platform administrator is required' USING ERRCODE='23514';
        END IF;
        RETURN NULL;
      END; $$;

CREATE FUNCTION public.protect_certification_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Certification evidence cannot be deleted'; END IF;
      IF NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.campaign_id<>OLD.campaign_id
        OR NEW.identity_id<>OLD.identity_id OR NEW.assignment_id<>OLD.assignment_id
        OR NEW.target_role_id IS DISTINCT FROM OLD.target_role_id OR NEW.target_authorization_id IS DISTINCT FROM OLD.target_authorization_id
        OR (OLD.decision IS NOT NULL AND (to_jsonb(NEW)-'version'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'version'-'updated_at'))
      THEN RAISE EXCEPTION 'Certification evidence is immutable'; END IF;
      RETURN NEW;
    END; $$;

CREATE FUNCTION public.protect_identity_type_key() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
        BEGIN
          IF NEW.key <> OLD.key THEN RAISE EXCEPTION 'Identity type keys are immutable'; END IF;
          RETURN NEW;
        END; $$;

CREATE FUNCTION public.protect_platform_application() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF OLD.connector_type='platform' AND (TG_OP='DELETE' OR NEW.connector_type IS DISTINCT FROM 'platform' OR NEW.status<>'active'
          OR NEW.provisioning_policy IS DISTINCT FROM '{"defaultAccountType":"user","accountPolicies":[{"accountType":"user","enabled":true}],"lifecyclePolicies":[],"attributeSyncPolicies":[]}'::jsonb
          OR NEW.connector_config<>'{}'::jsonb OR NEW.correlation_config<>'{"mode":"disabled"}'::jsonb OR NEW.authoritative_source IS NOT NULL) THEN
          RAISE EXCEPTION 'The built-in platform application cannot be removed or reconfigured' USING ERRCODE='23514';
        END IF;
        RETURN coalesce(NEW,OLD);
      END; $$;

CREATE FUNCTION public.protect_provisioning_account_type() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF OLD.payload ? 'accountType' AND (NEW.payload->>'accountType') IS DISTINCT FROM (OLD.payload->>'accountType') THEN
          RAISE EXCEPTION 'Provisioning account type is immutable' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.protect_provisioning_origin() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_OP='INSERT' THEN
          IF NEW.origin->>'type' NOT IN ('access_request','certification_decision','automatic_role_assignment','role_change','attribute_sync','lifecycle','aggregation','manual')
             OR NEW.origin->>'type' IS NULL OR COALESCE(NEW.origin->>'sourceId','')='' THEN
            RAISE EXCEPTION 'Provisioning requires an explicit origin' USING ERRCODE='23514';
          END IF;
          NEW.origin := NEW.origin || jsonb_build_object(
            'actor', current_setting('app.actor',true),
            'correlationId', current_setting('app.request_id',true),
            'recordedAt', now()
          );
        ELSIF NEW.origin IS DISTINCT FROM OLD.origin
           OR NEW.request_item_id IS DISTINCT FROM OLD.request_item_id
           OR NEW.certification_item_id IS DISTINCT FROM OLD.certification_item_id
           OR NEW.application_id IS DISTINCT FROM OLD.application_id
           OR NEW.identity_id IS DISTINCT FROM OLD.identity_id
           OR NEW.action IS DISTINCT FROM OLD.action THEN
          RAISE EXCEPTION 'Provisioning origin and target are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.request_item_id IS NOT NULL AND
          (NEW.origin->>'type'<>'access_request' OR NEW.origin->>'sourceId'<>NEW.request_item_id::text) THEN
          RAISE EXCEPTION 'Access request origin mismatch' USING ERRCODE='23514';
        END IF;
        IF NEW.certification_item_id IS NOT NULL AND
          (NEW.origin->>'type'<>'certification_decision' OR NEW.origin->>'sourceId'<>NEW.certification_item_id::text) THEN
          RAISE EXCEPTION 'Certification origin mismatch' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.protect_record_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id THEN
          RAISE EXCEPTION 'Record identity and tenant are immutable';
        END IF;
        NEW.version := OLD.version + 1;
        NEW.updated_at := clock_timestamp();
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.queue_identity_lifecycle_provisioning() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
        INSERT INTO provisioning_operations(tenant_id,application_id,identity_id,action,origin,payload)
        SELECT NEW.tenant_id,a.id,NEW.id,r.rule->>'action',
          jsonb_build_object('type','lifecycle','sourceId',NEW.id::text,'sourceVersion',NEW.version,'reason','Identity lifecycle status changed'),
          jsonb_build_object('identityStatus',NEW.status,'previousIdentityStatus',OLD.status,'accountType',p.policy->>'accountType','accountId',c.id)
        FROM applications a
        CROSS JOIN LATERAL jsonb_array_elements(a.provisioning_policy->'lifecyclePolicies') p(policy)
        CROSS JOIN LATERAL jsonb_array_elements(p.policy->'rules') r(rule)
        JOIN accounts c ON c.tenant_id=NEW.tenant_id AND c.application_id=a.id AND c.identity_id=NEW.id AND c.account_type=p.policy->>'accountType'
        WHERE a.tenant_id=NEW.tenant_id AND a.status='active' AND a.connector_type IS NOT NULL AND a.connector_type<>'platform'
          AND p.policy->>'enabled'='true' AND p.policy->>'identityType'=NEW.kind
          AND r.rule->>'toStatus'=NEW.status AND (r.rule->>'fromStatus' IS NULL OR r.rule->>'fromStatus'=OLD.status)
          AND r.rule->>'action' IN ('enable','disable','delete');
        -- Platform login safety is intrinsic system behavior, not a hidden user policy.
        INSERT INTO provisioning_operations(tenant_id,application_id,identity_id,action,origin,payload)
        SELECT NEW.tenant_id,a.id,NEW.id,CASE WHEN NEW.status='active' THEN 'enable' ELSE 'disable' END,
          jsonb_build_object('type','lifecycle','sourceId',NEW.id::text,'sourceVersion',NEW.version,'reason','Platform identity lifecycle status changed'),
          jsonb_build_object('identityStatus',NEW.status,'previousIdentityStatus',OLD.status,'accountType',c.account_type,'accountId',c.id)
        FROM applications a JOIN accounts c ON c.tenant_id=a.tenant_id AND c.application_id=a.id
        WHERE a.tenant_id=NEW.tenant_id AND a.connector_type='platform' AND c.identity_id=NEW.id;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.revoke_oauth_client_tokens() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        DELETE FROM auth_tokens WHERE tenant_id=NEW.tenant_id AND oauth_client_id=NEW.id;
        DELETE FROM oauth_codes WHERE tenant_id=NEW.tenant_id AND client_id=NEW.id;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.revoke_oauth_subject_access() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF TG_TABLE_NAME='users' THEN
          IF NOT NEW.enabled OR NEW.identity_id IS DISTINCT FROM OLD.identity_id OR NEW.email IS DISTINCT FROM OLD.email THEN
            DELETE FROM oauth_codes WHERE tenant_id=NEW.tenant_id AND (user_id=NEW.id OR client_id IN (SELECT id FROM oauth_clients WHERE tenant_id=NEW.tenant_id AND user_id=NEW.id));
            DELETE FROM auth_tokens WHERE tenant_id=NEW.tenant_id AND oauth_client_id IN (SELECT id FROM oauth_clients WHERE tenant_id=NEW.tenant_id AND user_id=NEW.id);
          END IF;
        ELSIF OLD.status='active' AND NEW.status<>'active' THEN
          DELETE FROM oauth_codes WHERE tenant_id=NEW.tenant_id AND (user_id IN (SELECT id FROM users WHERE tenant_id=NEW.tenant_id AND identity_id=NEW.id) OR client_id IN (SELECT c.id FROM oauth_clients c JOIN users u ON u.tenant_id=c.tenant_id AND u.id=c.user_id WHERE u.tenant_id=NEW.tenant_id AND u.identity_id=NEW.id));
          DELETE FROM auth_tokens WHERE tenant_id=NEW.tenant_id AND oauth_client_id IN (SELECT c.id FROM oauth_clients c JOIN users u ON u.tenant_id=c.tenant_id AND u.id=c.user_id WHERE u.tenant_id=NEW.tenant_id AND u.identity_id=NEW.id);
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.role_accepts_identity_type(t uuid, r uuid, k text) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
        WITH RECURSIVE nested(id) AS (
          SELECT r UNION SELECT ri.included_role_id FROM role_inclusions ri JOIN nested n ON n.id=ri.role_id WHERE ri.tenant_id=t
        ) SELECT NOT EXISTS(SELECT 1 FROM nested n JOIN roles role ON role.tenant_id=t AND role.id=n.id
          WHERE role.eligible_identity_types<>'[]'::jsonb AND NOT(role.eligible_identity_types ? k));
      $$;

CREATE FUNCTION public.seed_identity_type() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
        BEGIN
          INSERT INTO public.identity_types(tenant_id,key,display_name) VALUES(NEW.id,'human','Human');
          RETURN NEW;
        END; $$;

CREATE FUNCTION public.store_object_history() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      DECLARE previous_id bigint; event_id bigint; row_data jsonb; old_data jsonb; new_data jsonb;
        refs jsonb; ref record; subject_id uuid; account_identity uuid; tx bigint;
      BEGIN
        old_data:=NEW.before_data; new_data:=NEW.after_data;
        -- Freshness and physical row versions do not constitute a business change.
        IF NEW.entity_type NOT IN ('application_secrets','identity_providers') AND NEW.operation='UPDATE' AND
          (old_data-'version'-'updated_at'-'last_observed_at'-'observed_at') IS NOT DISTINCT FROM
          (new_data-'version'-'updated_at'-'last_observed_at'-'observed_at') THEN RETURN NEW; END IF;
        row_data:=COALESCE(new_data,old_data);
        tx:=txid_current();
        SELECT references_map INTO refs FROM history_types WHERE name=NEW.entity_type;
        IF NOT FOUND THEN RAISE EXCEPTION 'History policy missing for %',NEW.entity_type; END IF;
        INSERT INTO history_change_sets(tenant_id,transaction_id,actor,impersonator_user_id,request_id)
          VALUES(NEW.tenant_id,tx,NEW.actor,
            nullif(current_setting('app.impersonator_id',true),'')::uuid,NEW.request_id)
          ON CONFLICT DO NOTHING;
        SELECT sequence INTO previous_id FROM object_history
          WHERE tenant_id=NEW.tenant_id AND entity_type=NEW.entity_type AND entity_id=NEW.entity_id
          ORDER BY sequence DESC LIMIT 1;
        INSERT INTO object_history(tenant_id,entity_type,entity_id,operation,snapshot,previous_sequence,transaction_id,schema_version)
          VALUES(NEW.tenant_id,NEW.entity_type,NEW.entity_id,NEW.operation,new_data,previous_id,tx,COALESCE(NEW.schema_version,1))
          RETURNING sequence INTO event_id;
        INSERT INTO history_objects VALUES(NEW.tenant_id,NEW.entity_type,NEW.entity_id,
          COALESCE(row_data->>'display_name',row_data->>'name',row_data->>'username',row_data->>'key',row_data->>'email',NEW.entity_id::text),
          NEW.operation='DELETE',event_id)
          ON CONFLICT(tenant_id,entity_type,entity_id) DO UPDATE SET
            label=EXCLUDED.label,deleted=EXCLUDED.deleted,latest_sequence=EXCLUDED.latest_sequence;
        INSERT INTO history_subjects VALUES(NEW.tenant_id,NEW.entity_type,NEW.entity_id,event_id);
        FOR ref IN SELECT * FROM jsonb_each_text(refs) LOOP
          FOR subject_id IN SELECT DISTINCT value::uuid FROM (
            SELECT old_data->>ref.key AS value UNION SELECT new_data->>ref.key
          ) s WHERE value IS NOT NULL LOOP
            INSERT INTO history_subjects VALUES(NEW.tenant_id,ref.value,subject_id,event_id) ON CONFLICT DO NOTHING;
            IF ref.value='accounts' THEN
              SELECT identity_id INTO account_identity FROM accounts WHERE tenant_id=NEW.tenant_id AND id=subject_id;
              IF account_identity IS NOT NULL THEN
                INSERT INTO history_subjects VALUES(NEW.tenant_id,'identities',account_identity,event_id) ON CONFLICT DO NOTHING;
              END IF;
            END IF;
          END LOOP;
        END LOOP;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.sync_platform_workgroup_entitlement() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      DECLARE app uuid; entitlement uuid;
      BEGIN
        IF TG_OP='DELETE' THEN
          UPDATE authorizations SET status='archived' WHERE tenant_id=OLD.tenant_id AND id IN
            (SELECT authorization_id FROM platform_workgroup_entitlements
              WHERE tenant_id=OLD.tenant_id AND workgroup_id=OLD.id);
          RETURN OLD;
        END IF;
        SELECT id INTO app FROM applications WHERE tenant_id=NEW.tenant_id AND connector_type='platform';
        IF app IS NULL THEN RETURN NEW; END IF;
        INSERT INTO authorizations(tenant_id,application_id,external_id,name,description,kind,attributes)
          VALUES(NEW.tenant_id,app,'workgroup:'||NEW.id,'Workgroup: '||NEW.name,NEW.description,'group',
            jsonb_build_object('workgroupId',NEW.id))
          ON CONFLICT(tenant_id,application_id,kind,external_id) DO UPDATE
            SET name=EXCLUDED.name,description=EXCLUDED.description
          RETURNING id INTO entitlement;
        INSERT INTO platform_workgroup_entitlements(tenant_id,workgroup_id,authorization_id)
          VALUES(NEW.tenant_id,NEW.id,entitlement) ON CONFLICT DO NOTHING;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.track_identity_ownership() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN
        IF NEW.status<>'active' AND OLD.status='active' THEN
          INSERT INTO identity_ownership_tasks(tenant_id,identity_id,previous_owner_id)
          SELECT tenant_id,id,NEW.id FROM identities WHERE tenant_id=NEW.tenant_id AND owner_identity_id=NEW.id
          ON CONFLICT(tenant_id,identity_id) WHERE status='pending' DO NOTHING;
        END IF;
        IF NEW.owner_identity_id IS DISTINCT FROM OLD.owner_identity_id OR NEW.owner_workgroup_id IS DISTINCT FROM OLD.owner_workgroup_id THEN
          IF NEW.owner_workgroup_id IS NOT NULL OR EXISTS(SELECT 1 FROM identities WHERE tenant_id=NEW.tenant_id AND id=NEW.owner_identity_id AND status='active') THEN
            UPDATE identity_ownership_tasks SET status='resolved',resolved_at=now() WHERE tenant_id=NEW.tenant_id AND identity_id=NEW.id AND status='pending';
          END IF;
        END IF;
        RETURN NEW;
      END; $$;

CREATE FUNCTION public.track_taggable_object() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
      BEGIN
        IF TG_OP='DELETE' THEN
          DELETE FROM public.tagged_objects WHERE tenant_id=OLD.tenant_id AND resource=TG_TABLE_NAME AND id=OLD.id;
          RETURN OLD;
        END IF;
        INSERT INTO public.tagged_objects(tenant_id,resource,id) VALUES(NEW.tenant_id,TG_TABLE_NAME,NEW.id);
        RETURN NEW;
      END; $$;

CREATE TABLE public.access_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    item_id uuid NOT NULL,
    step_index integer NOT NULL,
    approver_identity_id uuid NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    comment text,
    decided_at timestamp with time zone,
    CONSTRAINT access_approvals_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'pending'::text, 'approved'::text, 'rejected'::text, 'skipped'::text]))),
    CONSTRAINT access_approvals_step_index_check CHECK ((step_index >= 0))
);

ALTER TABLE ONLY public.access_approvals FORCE ROW LEVEL SECURITY;

CREATE TABLE public.access_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    item_id uuid,
    identity_id uuid NOT NULL,
    subject text NOT NULL,
    message text NOT NULL,
    email_status text DEFAULT 'pending'::text NOT NULL,
    email_attempts integer DEFAULT 0 NOT NULL,
    email_next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    certification_item_id uuid,
    CONSTRAINT access_notifications_check CHECK (((((item_id IS NOT NULL))::integer + ((certification_item_id IS NOT NULL))::integer) = 1)),
    CONSTRAINT access_notifications_email_status_check CHECK ((email_status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.access_notifications FORCE ROW LEVEL SECURITY;

CREATE TABLE public.access_request_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    request_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    workflow_id uuid NOT NULL,
    workflow_steps jsonb NOT NULL,
    current_step integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reason text,
    action text DEFAULT 'grant'::text NOT NULL,
    fulfillment_note text,
    target_role_id uuid,
    target_authorization_id uuid,
    CONSTRAINT access_request_items_action_check CHECK ((action = ANY (ARRAY['grant'::text, 'remove'::text]))),
    CONSTRAINT access_request_items_current_step_check CHECK ((current_step >= 0)),
    CONSTRAINT access_request_items_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text]))),
    CONSTRAINT access_request_items_target_check CHECK (num_nonnulls(target_role_id,target_authorization_id)=1),
    CONSTRAINT access_request_items_workflow_steps_check CHECK ((jsonb_typeof(workflow_steps) = 'array'::text))
);

ALTER TABLE ONLY public.access_request_items FORCE ROW LEVEL SECURITY;

CREATE TABLE public.access_request_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    allow_self boolean DEFAULT true NOT NULL,
    delegation jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT access_request_policies_delegation_check CHECK ((jsonb_typeof(delegation) = 'array'::text))
);

ALTER TABLE ONLY public.access_request_policies FORCE ROW LEVEL SECURITY;

CREATE TABLE public.access_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    requester_identity_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    comment text,
    action text DEFAULT 'grant'::text NOT NULL,
    CONSTRAINT access_requests_action_check CHECK ((action = ANY (ARRAY['grant'::text, 'remove'::text]))),
    CONSTRAINT access_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'partial'::text])))
);

ALTER TABLE ONLY public.access_requests FORCE ROW LEVEL SECURITY;

CREATE TABLE public.access_workflow_bindings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    workflow_id uuid NOT NULL,
    action text DEFAULT 'grant'::text NOT NULL,
    target_role_id uuid,
    target_authorization_id uuid,
    CONSTRAINT access_workflow_bindings_action_check CHECK ((action = ANY (ARRAY['grant'::text, 'remove'::text]))),
    CONSTRAINT access_workflow_bindings_target_check CHECK (num_nonnulls(target_role_id,target_authorization_id)=1)
);

ALTER TABLE ONLY public.access_workflow_bindings FORCE ROW LEVEL SECURITY;

CREATE TABLE public.access_workflows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    name text NOT NULL,
    steps jsonb NOT NULL,
    active boolean DEFAULT true NOT NULL,
    CONSTRAINT access_workflows_name_check CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT access_workflows_steps_check CHECK ((jsonb_typeof(steps) = 'array'::text))
);

ALTER TABLE ONLY public.access_workflows FORCE ROW LEVEL SECURITY;

CREATE TABLE public.account_authorizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    application_id uuid NOT NULL,
    account_id uuid NOT NULL,
    authorization_id uuid NOT NULL,
    source text NOT NULL,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_authorizations_source_check CHECK ((length(btrim(source)) > 0))
);

ALTER TABLE ONLY public.account_authorizations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.account_observations (
    tenant_id uuid NOT NULL,
    account_id uuid NOT NULL,
    observed_at timestamp with time zone NOT NULL
);

ALTER TABLE ONLY public.account_observations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    application_id uuid NOT NULL,
    identity_id uuid,
    external_id text NOT NULL,
    username text NOT NULL,
    kind text DEFAULT 'personal'::text NOT NULL,
    status text DEFAULT 'unknown'::text NOT NULL,
    last_observed_at timestamp with time zone,
    attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    account_type text DEFAULT 'user'::text NOT NULL,
    manually_correlated boolean DEFAULT false NOT NULL,
    CONSTRAINT accounts_account_type_check CHECK ((account_type ~ '^[a-z][a-z0-9_-]{0,63}$'::text)),
    CONSTRAINT accounts_attributes_check CHECK ((jsonb_typeof(attributes) = 'object'::text)),
    CONSTRAINT accounts_external_id_check CHECK ((length(btrim(external_id)) > 0)),
    CONSTRAINT accounts_kind_check CHECK ((kind = ANY (ARRAY['personal'::text, 'service'::text, 'shared'::text]))),
    CONSTRAINT accounts_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text, 'locked'::text, 'deleted'::text, 'unknown'::text]))),
    CONSTRAINT accounts_username_check CHECK ((length(btrim(username)) > 0))
);

ALTER TABLE ONLY public.accounts FORCE ROW LEVEL SECURITY;

COMMENT ON COLUMN public.accounts.attributes IS 'Complete source attribute object from the latest full account observation; do not merge full snapshots.';

CREATE VIEW public.accounts_with_observation WITH (security_invoker='true') AS
 SELECT id,
    tenant_id,
    created_at,
    updated_at,
    version,
    application_id,
    identity_id,
    external_id,
    username,
    kind,
    status,
    public.account_last_observed(tenant_id, id, last_observed_at) AS last_observed_at,
    attributes,
    account_type,
    manually_correlated
   FROM public.accounts;

CREATE TABLE public.aggregation_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    application_id uuid NOT NULL,
    application_version integer NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    account_count integer DEFAULT 0 NOT NULL,
    authorization_count integer DEFAULT 0 NOT NULL,
    membership_count integer DEFAULT 0 NOT NULL,
    correlation jsonb,
    identities jsonb,
    error text,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT aggregation_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.aggregation_runs FORCE ROW LEVEL SECURITY;

CREATE TABLE public.aggregation_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    application_id uuid NOT NULL,
    actor text NOT NULL,
    impersonator_id uuid,
    status text DEFAULT 'queued'::text NOT NULL,
    csv text,
    attempts integer DEFAULT 0 NOT NULL,
    error text,
    lease_until timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    run_id uuid,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT aggregation_tasks_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'superseded'::text])))
);

ALTER TABLE ONLY public.aggregation_tasks FORCE ROW LEVEL SECURITY;

CREATE TABLE public.application_secrets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    application_id uuid NOT NULL,
    ciphertext text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

ALTER TABLE ONLY public.application_secrets FORCE ROW LEVEL SECURITY;

CREATE TABLE public.applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    name text NOT NULL,
    description text,
    status text DEFAULT 'active'::text NOT NULL,
    owner_identity_id uuid,
    attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    connector_type text,
    connector_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    missing_account_action text DEFAULT 'keep'::text NOT NULL,
    correlation_config jsonb DEFAULT '{"mode": "disabled"}'::jsonb NOT NULL,
    authoritative_source jsonb,
    owner_workgroup_id uuid,
    provisioning_policy jsonb DEFAULT '{"accountPolicies": [], "lifecyclePolicies": [], "defaultAccountType": "user", "attributeSyncPolicies": []}'::jsonb NOT NULL,
    account_schema jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT applications_attributes_check CHECK ((jsonb_typeof(attributes) = 'object'::text)),
    CONSTRAINT applications_authoritative_source_check CHECK (((authoritative_source IS NULL) OR (jsonb_typeof(authoritative_source) = 'object'::text))),
    CONSTRAINT applications_canonical_policy CHECK (public.canonical_provisioning_policy(provisioning_policy)),
    CONSTRAINT applications_connector_config_check CHECK ((jsonb_typeof(connector_config) = 'object'::text)),
    CONSTRAINT applications_connector_type_check CHECK ((connector_type = ANY (ARRAY['csv'::text, 'entra'::text, 'scim'::text, 'webservices'::text, 'platform'::text, 'workday'::text, 'successfactors'::text, 'bamboohr'::text, 'ldap'::text, 'aws-identity-center'::text, 'azure-devops'::text, 'atlassian'::text, 'slack'::text, 'notion'::text, 'figma'::text, 'asana'::text, 'miro'::text, 'datadog'::text, 'github-enterprise'::text, 'gitlab'::text, 'zoom'::text, 'okta'::text, 'google-workspace'::text]))),
    CONSTRAINT applications_correlation_config_check CHECK ((jsonb_typeof(correlation_config) = 'object'::text)),
    CONSTRAINT applications_missing_account_action_check CHECK ((missing_account_action = ANY (ARRAY['keep'::text, 'disable'::text]))),
    CONSTRAINT applications_name_check CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT applications_provisioning_policy_check CHECK ((jsonb_typeof(provisioning_policy) = 'object'::text)),
    CONSTRAINT applications_single_owner CHECK (((owner_identity_id IS NULL) OR (owner_workgroup_id IS NULL))),
    CONSTRAINT applications_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.applications FORCE ROW LEVEL SECURITY;




CREATE TABLE public.history_change_sets (
    tenant_id uuid NOT NULL,
    transaction_id bigint NOT NULL,
    actor text NOT NULL,
    impersonator_user_id uuid,
    request_id text,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    oauth_client_id uuid DEFAULT (NULLIF(current_setting('app.oauth_client_id'::text, true), ''::text))::uuid
);

ALTER TABLE ONLY public.history_change_sets FORCE ROW LEVEL SECURITY;

CREATE TABLE public.object_history (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
)
PARTITION BY HASH (tenant_id);

ALTER TABLE ONLY public.object_history FORCE ROW LEVEL SECURITY;

CREATE VIEW public.audit_events WITH (security_invoker='true') AS
 SELECT h.sequence,
    h.tenant_id,
    h.entity_type,
    h.entity_id,
    h.operation,
        CASE
            WHEN (h.operation = 'INSERT'::text) THEN NULL::jsonb
            ELSE p.snapshot
        END AS before_data,
    h.snapshot AS after_data,
    c.actor,
    c.request_id,
    h.occurred_at,
    h.transaction_id,
    h.schema_version,
    c.impersonator_user_id
   FROM ((public.object_history h
     LEFT JOIN public.object_history p ON (((p.tenant_id = h.tenant_id) AND (p.sequence = h.previous_sequence))))
     JOIN public.history_change_sets c ON (((c.tenant_id = h.tenant_id) AND (c.transaction_id = h.transaction_id))));

CREATE TABLE public.auth_tokens (
    hash text NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    impersonator_user_id uuid,
    parent_hash text,
    impersonation_id uuid,
    oauth_client_id uuid,
    oauth_grant text,
    resource text,
    CONSTRAINT auth_tokens_check CHECK ((((impersonator_user_id IS NULL) AND (parent_hash IS NULL) AND (impersonation_id IS NULL)) OR ((impersonator_user_id IS NOT NULL) AND (parent_hash IS NOT NULL) AND (impersonation_id IS NOT NULL) AND (kind = 'session'::text)))),
    CONSTRAINT auth_tokens_check1 CHECK ((((oauth_client_id IS NULL) AND (oauth_grant IS NULL)) OR ((oauth_client_id IS NOT NULL) AND (oauth_grant IS NOT NULL) AND (kind = 'session'::text)))),
    CONSTRAINT auth_tokens_kind_check CHECK ((kind = ANY (ARRAY['magic'::text, 'session'::text]))),
    CONSTRAINT auth_tokens_oauth_grant_check CHECK ((oauth_grant = ANY (ARRAY['client_credentials'::text, 'authorization_code'::text])))
);

ALTER TABLE ONLY public.auth_tokens FORCE ROW LEVEL SECURITY;

CREATE TABLE public.authorization_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    identity_id uuid NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    source text NOT NULL,
    reason text,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_until timestamp with time zone,
    authorization_id uuid NOT NULL,
    CONSTRAINT authorization_assignments_check CHECK (((valid_until IS NULL) OR (valid_until > valid_from))),
    CONSTRAINT authorization_assignments_source_check CHECK ((length(btrim(source)) > 0)),
    CONSTRAINT authorization_assignments_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])))
);

ALTER TABLE ONLY public.authorization_assignments FORCE ROW LEVEL SECURITY;

CREATE TABLE public.authorizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    application_id uuid NOT NULL,
    external_id text NOT NULL,
    name text NOT NULL,
    description text,
    kind text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    owner_identity_id uuid,
    privileged boolean DEFAULT false NOT NULL,
    attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    owner_workgroup_id uuid,
    provisioning_account_type text,
    CONSTRAINT authorizations_attributes_check CHECK ((jsonb_typeof(attributes) = 'object'::text)),
    CONSTRAINT authorizations_external_id_check CHECK ((length(btrim(external_id)) > 0)),
    CONSTRAINT authorizations_kind_check CHECK ((length(btrim(kind)) > 0)),
    CONSTRAINT authorizations_name_check CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT authorizations_provisioning_account_type_check CHECK ((provisioning_account_type ~ '^[a-z][a-z0-9_-]{0,63}$'::text)),
    CONSTRAINT authorizations_single_owner CHECK (((owner_identity_id IS NULL) OR (owner_workgroup_id IS NULL))),
    CONSTRAINT authorizations_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.authorizations FORCE ROW LEVEL SECURITY;

COMMENT ON COLUMN public.authorizations.attributes IS 'Source-specific entitlement attributes; no automatic JSON index.';

CREATE TABLE public.certification_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    name text NOT NULL,
    application_id uuid,
    identity_type text,
    reviewer_mode text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    launched_at timestamp with time zone,
    closed_at timestamp with time zone,
    closed_by uuid,
    close_comment text,
    created_by uuid NOT NULL,
    membership_type text DEFAULT 'all'::text NOT NULL,
    identity_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    role_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    authorization_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    CONSTRAINT certification_campaigns_check CHECK (((reviewer_mode <> 'application-owner'::text) OR (application_id IS NOT NULL))),
    CONSTRAINT certification_campaigns_membership_type_check CHECK ((membership_type = ANY (ARRAY['all'::text, 'role'::text, 'authorization'::text]))),
    CONSTRAINT certification_campaigns_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT certification_campaigns_reviewer_mode_check CHECK ((reviewer_mode = ANY (ARRAY['manager'::text, 'application-owner'::text, 'identity-owner'::text]))),
    CONSTRAINT certification_campaigns_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'closed'::text])))
);

ALTER TABLE ONLY public.certification_campaigns FORCE ROW LEVEL SECURITY;

CREATE TABLE public.certification_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    campaign_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    snapshot jsonb NOT NULL,
    reviewer_identity_id uuid,
    resolution_reason text,
    decision text,
    comment text,
    decided_at timestamp with time zone,
    decided_by uuid,
    decision_reviewer_id uuid,
    decision_reviewer_name text,
    next_reminder_at timestamp with time zone DEFAULT (now() + '1 day'::interval) NOT NULL,
    target_role_id uuid,
    target_authorization_id uuid,
    reviewer_workgroup_id uuid,
    decision_workgroup_name text,
    CONSTRAINT certification_independent_decider CHECK ((decision_reviewer_id IS DISTINCT FROM identity_id)),
    CONSTRAINT certification_items_check CHECK ((reviewer_identity_id IS DISTINCT FROM identity_id)),
    CONSTRAINT certification_items_check1 CHECK ((((decision IS NULL) AND (decided_at IS NULL) AND (decided_by IS NULL)) OR ((decision IS NOT NULL) AND (decided_at IS NOT NULL) AND (decided_by IS NOT NULL) AND (decision_reviewer_id IS NOT NULL)))),
    CONSTRAINT certification_items_decision_check CHECK ((decision = ANY (ARRAY['keep'::text, 'revoke'::text]))),
    CONSTRAINT certification_items_target_check CHECK (num_nonnulls(target_role_id,target_authorization_id)=1),
    CONSTRAINT certification_single_reviewer CHECK (((reviewer_identity_id IS NULL) OR (reviewer_workgroup_id IS NULL)))
);

ALTER TABLE ONLY public.certification_items FORCE ROW LEVEL SECURITY;

CREATE TABLE public.dashboard_demo_history (
    tenant_id uuid NOT NULL,
    sequence bigint NOT NULL,
    simulated_at timestamp with time zone NOT NULL
);

ALTER TABLE ONLY public.dashboard_demo_history FORCE ROW LEVEL SECURITY;

CREATE TABLE public.duty_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    CONSTRAINT duty_policies_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);

ALTER TABLE ONLY public.duty_policies FORCE ROW LEVEL SECURITY;

CREATE TABLE public.duty_policy_targets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    policy_id uuid NOT NULL,
    side text NOT NULL,
    role_id uuid,
    authorization_id uuid,
    CONSTRAINT duty_policy_targets_check CHECK ((num_nonnulls(role_id, authorization_id) = 1)),
    CONSTRAINT duty_policy_targets_side_check CHECK ((side = ANY (ARRAY['left'::text, 'right'::text])))
);

ALTER TABLE ONLY public.duty_policy_targets FORCE ROW LEVEL SECURITY;

CREATE TABLE public.duty_scans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    cursor uuid,
    processed_count integer DEFAULT 0 NOT NULL,
    violation_count integer DEFAULT 0 NOT NULL,
    finished_at timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    CONSTRAINT duty_scans_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text])))
);

ALTER TABLE ONLY public.duty_scans FORCE ROW LEVEL SECURITY;

CREATE TABLE public.duty_violations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    scan_id uuid NOT NULL,
    policy_id uuid NOT NULL,
    policy_name text NOT NULL,
    identity_id uuid NOT NULL,
    evidence jsonb NOT NULL
);

ALTER TABLE ONLY public.duty_violations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.external_identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    user_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.external_identities FORCE ROW LEVEL SECURITY;

CREATE TABLE public.governance_metric_collection (
    tenant_id uuid NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_success_at timestamp with time zone,
    last_error text,
    last_requested_by text,
    last_requested_at timestamp with time zone
);

ALTER TABLE ONLY public.governance_metric_collection FORCE ROW LEVEL SECURITY;

CREATE TABLE public.governance_metric_snapshots (
    tenant_id uuid NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    metrics jsonb NOT NULL,
    CONSTRAINT governance_metric_snapshots_metrics_check CHECK ((jsonb_typeof(metrics) = 'object'::text))
);

ALTER TABLE ONLY public.governance_metric_snapshots FORCE ROW LEVEL SECURITY;

CREATE TABLE public.history_objects (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    label text NOT NULL,
    deleted boolean NOT NULL,
    latest_sequence bigint NOT NULL
);

ALTER TABLE ONLY public.history_objects FORCE ROW LEVEL SECURITY;

CREATE TABLE public.history_subjects (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
)
PARTITION BY HASH (tenant_id);

ALTER TABLE ONLY public.history_subjects FORCE ROW LEVEL SECURITY;

CREATE TABLE public.history_subjects_0 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_1 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_10 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_11 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_12 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_13 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_14 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_15 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_2 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_3 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_4 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_5 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_6 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_7 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_8 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_subjects_9 (
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    sequence bigint NOT NULL
);

CREATE TABLE public.history_types (
    name text NOT NULL,
    references_map jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public.identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    display_name text NOT NULL,
    email text,
    kind text DEFAULT 'human'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    manager_id uuid,
    source text,
    external_id text,
    attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_account_type text DEFAULT 'user'::text NOT NULL,
    owner_identity_id uuid,
    owner_workgroup_id uuid,
    CONSTRAINT identities_attributes_check CHECK ((jsonb_typeof(attributes) = 'object'::text)),
    CONSTRAINT identities_check CHECK ((manager_id <> id)),
    CONSTRAINT identities_check1 CHECK ((((source IS NULL) AND (external_id IS NULL)) OR ((source IS NOT NULL) AND (external_id IS NOT NULL) AND (length(btrim(source)) > 0) AND (length(btrim(external_id)) > 0)))),
    CONSTRAINT identities_display_name_check CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT identity_not_self_owned CHECK ((owner_identity_id IS DISTINCT FROM id)),
    CONSTRAINT identity_one_owner CHECK (((owner_identity_id IS NULL) OR (owner_workgroup_id IS NULL)))
);

ALTER TABLE ONLY public.identities FORCE ROW LEVEL SECURITY;

COMMENT ON COLUMN public.identities.kind IS 'Tenant-defined identity type key; defaults to human.';

COMMENT ON COLUMN public.identities.attributes IS 'Values described by definitions for this tenant and identity type.';

CREATE TABLE public.identity_attribute_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key text NOT NULL,
    display_name text NOT NULL,
    description text,
    data_type text NOT NULL,
    required boolean DEFAULT false NOT NULL,
    multi_valued boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    identity_type text DEFAULT 'human'::text NOT NULL,
    hidden boolean DEFAULT false NOT NULL,
    section text,
    CONSTRAINT identity_attribute_definitions_data_type_check CHECK ((data_type = ANY (ARRAY['string'::text, 'number'::text, 'boolean'::text, 'object'::text]))),
    CONSTRAINT identity_attribute_definitions_display_name_check CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT identity_attribute_definitions_key_check CHECK (((key ~ '^[A-Za-z][A-Za-z0-9_]{0,119}$'::text) AND (key <> ALL (ARRAY['constructor'::text, 'prototype'::text, '__proto__'::text])))),
    CONSTRAINT identity_attribute_definitions_section_check CHECK (((section IS NULL) OR (length(section) <= 120)))
);

ALTER TABLE ONLY public.identity_attribute_definitions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.identity_attribute_mappings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_type text NOT NULL,
    application_id uuid NOT NULL,
    rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT identity_attribute_mappings_rules_check CHECK ((jsonb_typeof(rules) = 'array'::text))
);

ALTER TABLE ONLY public.identity_attribute_mappings FORCE ROW LEVEL SECURITY;

CREATE TABLE public.identity_attribute_refresh_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_type text NOT NULL,
    rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT identity_attribute_refresh_plans_rules_check CHECK ((jsonb_typeof(rules) = 'array'::text))
);

ALTER TABLE ONLY public.identity_attribute_refresh_plans FORCE ROW LEVEL SECURITY;

CREATE TABLE public.identity_ownership_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    previous_owner_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT identity_ownership_tasks_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'resolved'::text])))
);

ALTER TABLE ONLY public.identity_ownership_tasks FORCE ROW LEVEL SECURITY;

CREATE TABLE public.identity_providers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    issuer text NOT NULL,
    client_id text NOT NULL,
    secret_ciphertext text,
    auth_method text NOT NULL,
    scopes text DEFAULT 'openid profile email'::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    allow_signup boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT identity_providers_auth_method_check CHECK ((auth_method = ANY (ARRAY['client_secret_basic'::text, 'client_secret_post'::text, 'none'::text])))
);

ALTER TABLE ONLY public.identity_providers FORCE ROW LEVEL SECURITY;

CREATE TABLE public.identity_refresh_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_type text NOT NULL,
    plan_version integer DEFAULT 0 NOT NULL,
    plan_rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    total_count integer DEFAULT 0 NOT NULL,
    processed_count integer DEFAULT 0 NOT NULL,
    last_identity_id uuid,
    error text,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    requested_by text DEFAULT 'system:identity-refresh'::text NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    CONSTRAINT identity_refresh_tasks_plan_rules_check CHECK ((jsonb_typeof(plan_rules) = 'array'::text)),
    CONSTRAINT identity_refresh_tasks_processed_count_check CHECK ((processed_count >= 0)),
    CONSTRAINT identity_refresh_tasks_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text]))),
    CONSTRAINT identity_refresh_tasks_total_count_check CHECK ((total_count >= 0))
);

ALTER TABLE ONLY public.identity_refresh_tasks FORCE ROW LEVEL SECURITY;

CREATE TABLE public.identity_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key text NOT NULL,
    display_name text NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    statuses jsonb DEFAULT '["active", "inactive", "archived"]'::jsonb NOT NULL,
    category text DEFAULT 'person'::text NOT NULL,
    require_owner boolean DEFAULT false NOT NULL,
    CONSTRAINT identity_types_category_check CHECK ((category = ANY (ARRAY['person'::text, 'workload'::text, 'device'::text, 'other'::text]))),
    CONSTRAINT identity_types_display_name_check CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT identity_types_key_check CHECK ((key ~ '^[a-z][a-z0-9_-]{0,63}$'::text)),
    CONSTRAINT identity_types_statuses_check CHECK (((jsonb_typeof(statuses) = 'array'::text) AND (statuses ? 'active'::text)))
);

ALTER TABLE ONLY public.identity_types FORCE ROW LEVEL SECURITY;

CREATE TABLE public.impersonation_sessions (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    impersonator_user_id uuid NOT NULL,
    user_id uuid NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone
);

ALTER TABLE ONLY public.impersonation_sessions FORCE ROW LEVEL SECURITY;







CREATE TABLE public.managed_tenants (
    manager_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL
);

ALTER TABLE ONLY public.managed_tenants FORCE ROW LEVEL SECURITY;

CREATE TABLE public.manager_oauth (
    state_hash text NOT NULL,
    browser_hash text NOT NULL,
    provider text NOT NULL,
    verifier text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:10:00'::interval) NOT NULL
);

CREATE TABLE public.manager_tokens (
    hash text NOT NULL,
    manager_id uuid NOT NULL,
    kind text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT manager_tokens_kind_check CHECK ((kind = ANY (ARRAY['magic'::text, 'session'::text])))
);


CREATE TABLE public.oauth_clients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    name character varying(120) NOT NULL,
    secret_hash text NOT NULL,
    credential_version integer DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    client_credentials boolean DEFAULT true NOT NULL,
    authorization_code boolean DEFAULT false NOT NULL,
    redirect_uris jsonb DEFAULT '[]'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    dynamic_registration boolean DEFAULT false NOT NULL,
    token_endpoint_auth_method text DEFAULT 'client_secret_post'::text NOT NULL,
    CONSTRAINT oauth_clients_redirect_uris_check CHECK ((jsonb_typeof(redirect_uris) = 'array'::text)),
    CONSTRAINT oauth_clients_token_endpoint_auth_method_check CHECK ((token_endpoint_auth_method = ANY (ARRAY['none'::text, 'client_secret_post'::text, 'client_secret_basic'::text]))),
    CONSTRAINT oauth_dynamic_public CHECK (((NOT dynamic_registration) OR ((user_id IS NULL) AND (NOT client_credentials) AND authorization_code))),
    CONSTRAINT oauth_static_subject CHECK ((dynamic_registration OR (user_id IS NOT NULL)))
);

ALTER TABLE ONLY public.oauth_clients FORCE ROW LEVEL SECURITY;

CREATE TABLE public.oauth_codes (
    hash text NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    user_id uuid NOT NULL,
    redirect_uri text NOT NULL,
    challenge text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    resource text
);

ALTER TABLE ONLY public.oauth_codes FORCE ROW LEVEL SECURITY;

CREATE TABLE public.object_history_0 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_1 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_10 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_11 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_12 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_13 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_14 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_15 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_2 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_3 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_4 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_5 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_6 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_7 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_8 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_history_9 (
    tenant_id uuid NOT NULL,
    sequence bigint DEFAULT nextval('public.audit_events_sequence_seq'::regclass) NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    operation text NOT NULL,
    snapshot jsonb,
    previous_sequence bigint,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    transaction_id bigint NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT object_history_check CHECK (((operation = 'DELETE'::text) = (snapshot IS NULL))),
    CONSTRAINT object_history_operation_check CHECK ((operation = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

CREATE TABLE public.object_tag_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    resource text NOT NULL,
    object_id uuid NOT NULL,
    tag_id uuid NOT NULL
);

ALTER TABLE ONLY public.object_tag_assignments FORCE ROW LEVEL SECURITY;

CREATE TABLE public.object_tags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    CONSTRAINT object_tags_name_check CHECK ((length(btrim((name)::text)) > 0))
);

ALTER TABLE ONLY public.object_tags FORCE ROW LEVEL SECURITY;

CREATE TABLE public.oidc_flows (
    state_hash text NOT NULL,
    tenant_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    provider_version integer NOT NULL,
    browser_hash text NOT NULL,
    verifier text NOT NULL,
    nonce text NOT NULL,
    linking_user_id uuid,
    session_hash text,
    expires_at timestamp with time zone DEFAULT (now() + '00:10:00'::interval) NOT NULL
);

ALTER TABLE ONLY public.oidc_flows FORCE ROW LEVEL SECURITY;

CREATE TABLE public.platform_memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    permission_id uuid NOT NULL
);

ALTER TABLE ONLY public.platform_memberships FORCE ROW LEVEL SECURITY;

CREATE TABLE public.platform_permissions (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    capability text NOT NULL,
    scope text DEFAULT 'tenant'::text NOT NULL,
    resource text,
    object_id uuid,
    tag_id uuid,
    CONSTRAINT platform_permissions_capability_check CHECK ((capability = ANY (ARRAY['platform.admin'::text, 'platform.login'::text, 'applications.read'::text, 'identities.read'::text, 'accounts.read'::text, 'roles.read'::text, 'workgroups.read'::text]))),
    CONSTRAINT platform_permissions_check1 CHECK ((((scope = 'tenant'::text) AND (object_id IS NULL) AND (tag_id IS NULL)) OR ((scope = 'object'::text) AND (object_id IS NOT NULL) AND (tag_id IS NULL)) OR ((scope = 'tag'::text) AND (tag_id IS NOT NULL) AND (object_id IS NULL)))),
    CONSTRAINT platform_permissions_resource_check CHECK ((((capability = ANY (ARRAY['platform.admin'::text, 'platform.login'::text])) AND (resource IS NULL) AND (scope = 'tenant'::text)) OR ((resource IS NOT NULL) AND (resource = ANY (ARRAY['applications'::text, 'identities'::text, 'accounts'::text, 'roles'::text, 'workgroups'::text])) AND (capability = (resource || '.read'::text))))),
    CONSTRAINT platform_permissions_scope_check CHECK ((scope = ANY (ARRAY['tenant'::text, 'object'::text, 'tag'::text])))
);

ALTER TABLE ONLY public.platform_permissions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.platform_workgroup_entitlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    workgroup_id uuid NOT NULL,
    authorization_id uuid NOT NULL
);

ALTER TABLE ONLY public.platform_workgroup_entitlements FORCE ROW LEVEL SECURITY;

CREATE TABLE public.provisioning_memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    application_id uuid NOT NULL,
    account_id uuid NOT NULL,
    authorization_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

ALTER TABLE ONLY public.provisioning_memberships FORCE ROW LEVEL SECURITY;

CREATE TABLE public.provisioning_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    application_id uuid NOT NULL,
    identity_id uuid,
    account_id uuid,
    action text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    error text,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    request_item_id uuid,
    fulfillment text DEFAULT 'unverified'::text NOT NULL,
    verified_at timestamp with time zone,
    attested_at timestamp with time zone,
    attested_by text,
    attestation text,
    owner_identity_id uuid,
    owner_workgroup_id uuid,
    certification_item_id uuid,
    origin jsonb NOT NULL,
    CONSTRAINT provisioning_operations_action_check CHECK ((action = ANY (ARRAY['reconcile'::text, 'create'::text, 'update'::text, 'enable'::text, 'disable'::text, 'delete'::text, 'assign'::text, 'unassign'::text]))),
    CONSTRAINT provisioning_operations_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT provisioning_operations_check CHECK (((request_item_id IS NULL) OR (certification_item_id IS NULL))),
    CONSTRAINT provisioning_operations_fulfillment_check CHECK ((fulfillment = ANY (ARRAY['unverified'::text, 'pending'::text, 'running'::text, 'failed'::text, 'manual'::text, 'awaiting_verification'::text, 'verified'::text, 'needs_account'::text]))),
    CONSTRAINT provisioning_operations_payload_check CHECK ((jsonb_typeof(payload) = 'object'::text)),
    CONSTRAINT provisioning_operations_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text]))),
    CONSTRAINT provisioning_origin_shape CHECK (((jsonb_typeof(origin) = 'object'::text) AND ((origin ->> 'type'::text) IS NOT NULL) AND ((origin ->> 'sourceId'::text) IS NOT NULL) AND (COALESCE(length(btrim((origin ->> 'reason'::text))), 0) > 0)))
);

ALTER TABLE ONLY public.provisioning_operations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.role_assignment_tasks (
    tenant_id uuid NOT NULL,
    role_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text
);

ALTER TABLE ONLY public.role_assignment_tasks FORCE ROW LEVEL SECURITY;

CREATE TABLE public.role_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    identity_id uuid NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    source text NOT NULL,
    reason text,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_until timestamp with time zone,
    role_id uuid NOT NULL,
    CONSTRAINT role_assignments_check CHECK (((valid_until IS NULL) OR (valid_until > valid_from))),
    CONSTRAINT role_assignments_source_check CHECK ((length(btrim(source)) > 0)),
    CONSTRAINT role_assignments_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])))
);

ALTER TABLE ONLY public.role_assignments FORCE ROW LEVEL SECURITY;

CREATE TABLE public.role_authorizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    role_id uuid NOT NULL,
    authorization_id uuid NOT NULL,
    account_type text,
    CONSTRAINT role_authorizations_account_type_check CHECK ((account_type ~ '^[a-z][a-z0-9_-]{0,63}$'::text))
);

ALTER TABLE ONLY public.role_authorizations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.role_inclusions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    role_id uuid NOT NULL,
    included_role_id uuid NOT NULL,
    CONSTRAINT role_inclusions_check CHECK ((role_id <> included_role_id))
);

ALTER TABLE ONLY public.role_inclusions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    description text,
    kind text DEFAULT 'business'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    owner_identity_id uuid,
    assignment_rule jsonb,
    owner_workgroup_id uuid,
    eligible_identity_types jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT roles_assignment_rule_check CHECK (assignment_rule IS NULL OR (jsonb_typeof(assignment_rule)='object' AND assignment_rule ? 'type' AND jsonb_typeof(assignment_rule->'type')='string' AND assignment_rule->>'type' IN ('filter','javascript'))),
    CONSTRAINT roles_eligible_identity_types_check CHECK ((jsonb_typeof(eligible_identity_types) = 'array'::text)),
    CONSTRAINT roles_kind_check CHECK ((kind = ANY (ARRAY['business'::text, 'technical'::text]))),
    CONSTRAINT roles_name_check CHECK ((length(btrim((name)::text)) > 0)),
    CONSTRAINT roles_single_owner CHECK (((owner_identity_id IS NULL) OR (owner_workgroup_id IS NULL))),
    CONSTRAINT roles_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.roles FORCE ROW LEVEL SECURITY;

CREATE TABLE public.saved_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    definition jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT saved_reports_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT saved_reports_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'shared'::text])))
);

ALTER TABLE ONLY public.saved_reports FORCE ROW LEVEL SECURITY;

CREATE TABLE public.scheduled_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    kind text NOT NULL,
    identity_type text,
    application_id uuid,
    interval_minutes integer NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    next_run_at timestamp with time zone,
    last_run_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT scheduled_tasks_check CHECK ((((kind = 'identity_refresh'::text) AND (identity_type IS NOT NULL) AND (application_id IS NULL)) OR ((kind = 'aggregation'::text) AND (application_id IS NOT NULL) AND (identity_type IS NULL)) OR ((kind = 'duty_scan'::text) AND (application_id IS NULL) AND (identity_type IS NULL)))),
    CONSTRAINT scheduled_tasks_interval_minutes_check CHECK (((interval_minutes >= 5) AND (interval_minutes <= 525600))),
    CONSTRAINT scheduled_tasks_kind_check CHECK ((kind = ANY (ARRAY['identity_refresh'::text, 'aggregation'::text, 'duty_scan'::text])))
);

ALTER TABLE ONLY public.scheduled_tasks FORCE ROW LEVEL SECURITY;

CREATE TABLE public.scim_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    resource_type text NOT NULL,
    external_id text,
    status text NOT NULL,
    result jsonb,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT scim_operations_status_check CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.scim_operations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.tagged_objects (
    tenant_id uuid NOT NULL,
    resource text NOT NULL,
    id uuid NOT NULL,
    CONSTRAINT tagged_objects_resource_check CHECK ((resource = ANY (ARRAY['applications'::text, 'identities'::text, 'accounts'::text, 'roles'::text, 'workgroups'::text])))
);

ALTER TABLE ONLY public.tagged_objects FORCE ROW LEVEL SECURITY;

CREATE TABLE public.tenant_managers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(254) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(120) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenants_name_check CHECK ((length(btrim((name)::text)) > 0))
);

ALTER TABLE ONLY public.tenants FORCE ROW LEVEL SECURITY;

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    email character varying(254),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    identity_id uuid
);

ALTER TABLE ONLY public.users FORCE ROW LEVEL SECURITY;

CREATE TABLE public.workgroup_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    workgroup_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

ALTER TABLE ONLY public.workgroup_members FORCE ROW LEVEL SECURITY;

CREATE TABLE public.workgroups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT workgroups_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);

ALTER TABLE ONLY public.workgroups FORCE ROW LEVEL SECURITY;

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_0 FOR VALUES WITH (modulus 16, remainder 0);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_1 FOR VALUES WITH (modulus 16, remainder 1);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_10 FOR VALUES WITH (modulus 16, remainder 10);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_11 FOR VALUES WITH (modulus 16, remainder 11);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_12 FOR VALUES WITH (modulus 16, remainder 12);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_13 FOR VALUES WITH (modulus 16, remainder 13);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_14 FOR VALUES WITH (modulus 16, remainder 14);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_15 FOR VALUES WITH (modulus 16, remainder 15);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_2 FOR VALUES WITH (modulus 16, remainder 2);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_3 FOR VALUES WITH (modulus 16, remainder 3);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_4 FOR VALUES WITH (modulus 16, remainder 4);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_5 FOR VALUES WITH (modulus 16, remainder 5);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_6 FOR VALUES WITH (modulus 16, remainder 6);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_7 FOR VALUES WITH (modulus 16, remainder 7);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_8 FOR VALUES WITH (modulus 16, remainder 8);

ALTER TABLE ONLY public.history_subjects ATTACH PARTITION public.history_subjects_9 FOR VALUES WITH (modulus 16, remainder 9);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_0 FOR VALUES WITH (modulus 16, remainder 0);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_1 FOR VALUES WITH (modulus 16, remainder 1);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_10 FOR VALUES WITH (modulus 16, remainder 10);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_11 FOR VALUES WITH (modulus 16, remainder 11);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_12 FOR VALUES WITH (modulus 16, remainder 12);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_13 FOR VALUES WITH (modulus 16, remainder 13);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_14 FOR VALUES WITH (modulus 16, remainder 14);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_15 FOR VALUES WITH (modulus 16, remainder 15);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_2 FOR VALUES WITH (modulus 16, remainder 2);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_3 FOR VALUES WITH (modulus 16, remainder 3);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_4 FOR VALUES WITH (modulus 16, remainder 4);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_5 FOR VALUES WITH (modulus 16, remainder 5);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_6 FOR VALUES WITH (modulus 16, remainder 6);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_7 FOR VALUES WITH (modulus 16, remainder 7);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_8 FOR VALUES WITH (modulus 16, remainder 8);

ALTER TABLE ONLY public.object_history ATTACH PARTITION public.object_history_9 FOR VALUES WITH (modulus 16, remainder 9);

ALTER TABLE ONLY public.access_approvals
    ADD CONSTRAINT access_approvals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_approvals
    ADD CONSTRAINT access_approvals_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.access_approvals
    ADD CONSTRAINT access_approvals_tenant_id_item_id_step_index_approver_iden_key UNIQUE (tenant_id, item_id, step_index, approver_identity_id);

ALTER TABLE ONLY public.access_notifications
    ADD CONSTRAINT access_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_notifications
    ADD CONSTRAINT access_notifications_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.access_request_policies
    ADD CONSTRAINT access_request_policies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_request_policies
    ADD CONSTRAINT access_request_policies_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.access_request_policies
    ADD CONSTRAINT access_request_policies_tenant_id_key UNIQUE (tenant_id);

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_target_action_key UNIQUE NULLS NOT DISTINCT (tenant_id, target_role_id, target_authorization_id, action);

ALTER TABLE ONLY public.access_workflows
    ADD CONSTRAINT access_workflows_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.access_workflows
    ADD CONSTRAINT access_workflows_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.account_authorizations
    ADD CONSTRAINT account_authorizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account_authorizations
    ADD CONSTRAINT account_authorizations_tenant_id_account_id_authorization_i_key UNIQUE (tenant_id, account_id, authorization_id);

ALTER TABLE ONLY public.account_authorizations
    ADD CONSTRAINT account_authorizations_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.account_observations
    ADD CONSTRAINT account_observations_pkey PRIMARY KEY (tenant_id, account_id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_source_type_key UNIQUE (tenant_id, application_id, account_type, external_id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_tenant_id_application_id_id_key UNIQUE (tenant_id, application_id, id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.aggregation_runs
    ADD CONSTRAINT aggregation_run_tenant_id UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.aggregation_runs
    ADD CONSTRAINT aggregation_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.aggregation_tasks
    ADD CONSTRAINT aggregation_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.aggregation_tasks
    ADD CONSTRAINT aggregation_tasks_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.application_secrets
    ADD CONSTRAINT application_secrets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.application_secrets
    ADD CONSTRAINT application_secrets_tenant_id_application_id_key UNIQUE (tenant_id, application_id);

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_tenant_id_id_key UNIQUE (tenant_id, id);


ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY public.authorization_assignments
    ADD CONSTRAINT authorization_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.authorization_assignments
    ADD CONSTRAINT authorization_assignments_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_tenant_id_application_id_id_key UNIQUE (tenant_id, application_id, id);

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_tenant_id_application_id_kind_external_id_key UNIQUE (tenant_id, application_id, kind, external_id);

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_campaign_assignment_key UNIQUE NULLS NOT DISTINCT (tenant_id, campaign_id, target_role_id, target_authorization_id, assignment_id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.dashboard_demo_history
    ADD CONSTRAINT dashboard_demo_history_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.duty_policies
    ADD CONSTRAINT duty_policies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.duty_policies
    ADD CONSTRAINT duty_policies_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.duty_policy_targets
    ADD CONSTRAINT duty_policy_targets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.duty_policy_targets
    ADD CONSTRAINT duty_policy_targets_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.duty_scans
    ADD CONSTRAINT duty_scans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.duty_scans
    ADD CONSTRAINT duty_scans_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_tenant_id_scan_id_policy_id_identity_id_key UNIQUE (tenant_id, scan_id, policy_id, identity_id);

ALTER TABLE ONLY public.external_identities
    ADD CONSTRAINT external_identities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.external_identities
    ADD CONSTRAINT external_identities_tenant_id_provider_id_issuer_subject_key UNIQUE (tenant_id, provider_id, issuer, subject);

ALTER TABLE ONLY public.external_identities
    ADD CONSTRAINT external_identities_tenant_id_provider_id_user_id_key UNIQUE (tenant_id, provider_id, user_id);

ALTER TABLE ONLY public.governance_metric_collection
    ADD CONSTRAINT governance_metric_collection_pkey PRIMARY KEY (tenant_id);

ALTER TABLE ONLY public.governance_metric_snapshots
    ADD CONSTRAINT governance_metric_snapshots_pkey PRIMARY KEY (tenant_id, captured_at);

ALTER TABLE ONLY public.history_change_sets
    ADD CONSTRAINT history_change_sets_pkey PRIMARY KEY (tenant_id, transaction_id);

ALTER TABLE ONLY public.history_objects
    ADD CONSTRAINT history_objects_pkey PRIMARY KEY (tenant_id, entity_type, entity_id);

ALTER TABLE ONLY public.history_subjects
    ADD CONSTRAINT history_subjects_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_0
    ADD CONSTRAINT history_subjects_0_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_10
    ADD CONSTRAINT history_subjects_10_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_11
    ADD CONSTRAINT history_subjects_11_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_12
    ADD CONSTRAINT history_subjects_12_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_13
    ADD CONSTRAINT history_subjects_13_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_14
    ADD CONSTRAINT history_subjects_14_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_15
    ADD CONSTRAINT history_subjects_15_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_1
    ADD CONSTRAINT history_subjects_1_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_2
    ADD CONSTRAINT history_subjects_2_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_3
    ADD CONSTRAINT history_subjects_3_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_4
    ADD CONSTRAINT history_subjects_4_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_5
    ADD CONSTRAINT history_subjects_5_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_6
    ADD CONSTRAINT history_subjects_6_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_7
    ADD CONSTRAINT history_subjects_7_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_8
    ADD CONSTRAINT history_subjects_8_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_subjects_9
    ADD CONSTRAINT history_subjects_9_pkey PRIMARY KEY (tenant_id, entity_type, entity_id, sequence);

ALTER TABLE ONLY public.history_types
    ADD CONSTRAINT history_types_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identity_attribute_definitions
    ADD CONSTRAINT identity_attribute_definitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_attribute_definitions
    ADD CONSTRAINT identity_attribute_definitions_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identity_attribute_definitions
    ADD CONSTRAINT identity_attribute_definitions_tenant_id_identity_type_key_key UNIQUE (tenant_id, identity_type, key);

ALTER TABLE ONLY public.identity_attribute_mappings
    ADD CONSTRAINT identity_attribute_mappings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_attribute_mappings
    ADD CONSTRAINT identity_attribute_mappings_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identity_attribute_mappings
    ADD CONSTRAINT identity_attribute_mappings_tenant_id_identity_type_applica_key UNIQUE (tenant_id, identity_type, application_id);

ALTER TABLE ONLY public.identity_attribute_refresh_plans
    ADD CONSTRAINT identity_attribute_refresh_plans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_attribute_refresh_plans
    ADD CONSTRAINT identity_attribute_refresh_plans_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identity_attribute_refresh_plans
    ADD CONSTRAINT identity_attribute_refresh_plans_tenant_id_identity_type_key UNIQUE (tenant_id, identity_type);

ALTER TABLE ONLY public.identity_ownership_tasks
    ADD CONSTRAINT identity_ownership_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_providers
    ADD CONSTRAINT identity_providers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_providers
    ADD CONSTRAINT identity_providers_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identity_refresh_tasks
    ADD CONSTRAINT identity_refresh_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_refresh_tasks
    ADD CONSTRAINT identity_refresh_tasks_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identity_source_type_key UNIQUE (tenant_id, source, source_account_type, external_id);

ALTER TABLE ONLY public.identity_types
    ADD CONSTRAINT identity_types_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_types
    ADD CONSTRAINT identity_types_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.identity_types
    ADD CONSTRAINT identity_types_tenant_id_key_key UNIQUE (tenant_id, key);

ALTER TABLE ONLY public.impersonation_sessions
    ADD CONSTRAINT impersonation_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.impersonation_sessions
    ADD CONSTRAINT impersonation_sessions_tenant_id_id_key UNIQUE (tenant_id, id);







ALTER TABLE ONLY public.managed_tenants
    ADD CONSTRAINT managed_tenants_pkey PRIMARY KEY (manager_id, tenant_id);

ALTER TABLE ONLY public.manager_oauth
    ADD CONSTRAINT manager_oauth_pkey PRIMARY KEY (state_hash);

ALTER TABLE ONLY public.manager_tokens
    ADD CONSTRAINT manager_tokens_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_tenant_id_user_id_key UNIQUE (tenant_id, user_id);

ALTER TABLE ONLY public.oauth_codes
    ADD CONSTRAINT oauth_codes_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY public.object_history
    ADD CONSTRAINT object_history_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_0
    ADD CONSTRAINT object_history_0_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_10
    ADD CONSTRAINT object_history_10_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_11
    ADD CONSTRAINT object_history_11_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_12
    ADD CONSTRAINT object_history_12_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_13
    ADD CONSTRAINT object_history_13_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_14
    ADD CONSTRAINT object_history_14_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_15
    ADD CONSTRAINT object_history_15_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_1
    ADD CONSTRAINT object_history_1_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_2
    ADD CONSTRAINT object_history_2_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_3
    ADD CONSTRAINT object_history_3_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_4
    ADD CONSTRAINT object_history_4_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_5
    ADD CONSTRAINT object_history_5_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_6
    ADD CONSTRAINT object_history_6_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_7
    ADD CONSTRAINT object_history_7_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_8
    ADD CONSTRAINT object_history_8_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_history_9
    ADD CONSTRAINT object_history_9_pkey PRIMARY KEY (tenant_id, sequence);

ALTER TABLE ONLY public.object_tag_assignments
    ADD CONSTRAINT object_tag_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.object_tag_assignments
    ADD CONSTRAINT object_tag_assignments_tenant_id_resource_object_id_tag_id_key UNIQUE (tenant_id, resource, object_id, tag_id);

ALTER TABLE ONLY public.object_tags
    ADD CONSTRAINT object_tags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.object_tags
    ADD CONSTRAINT object_tags_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.object_tags
    ADD CONSTRAINT object_tags_tenant_id_name_key UNIQUE (tenant_id, name);

ALTER TABLE ONLY public.oidc_flows
    ADD CONSTRAINT oidc_flows_pkey PRIMARY KEY (state_hash);

ALTER TABLE ONLY public.platform_memberships
    ADD CONSTRAINT platform_memberships_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_memberships
    ADD CONSTRAINT platform_memberships_tenant_id_user_id_permission_id_key UNIQUE (tenant_id, user_id, permission_id);

ALTER TABLE ONLY public.platform_permissions
    ADD CONSTRAINT platform_permissions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_permissions
    ADD CONSTRAINT platform_permissions_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.platform_workgroup_entitlements
    ADD CONSTRAINT platform_workgroup_entitlements_id_key UNIQUE (id);

ALTER TABLE ONLY public.platform_workgroup_entitlements
    ADD CONSTRAINT platform_workgroup_entitlements_pkey PRIMARY KEY (tenant_id, workgroup_id);

ALTER TABLE ONLY public.platform_workgroup_entitlements
    ADD CONSTRAINT platform_workgroup_entitlements_tenant_id_authorization_id_key UNIQUE (tenant_id, authorization_id);

ALTER TABLE ONLY public.provisioning_memberships
    ADD CONSTRAINT provisioning_memberships_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.provisioning_memberships
    ADD CONSTRAINT provisioning_memberships_tenant_id_account_id_authorization_key UNIQUE (tenant_id, account_id, authorization_id);

ALTER TABLE ONLY public.provisioning_memberships
    ADD CONSTRAINT provisioning_memberships_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.role_assignment_tasks
    ADD CONSTRAINT role_assignment_tasks_pkey PRIMARY KEY (tenant_id, role_id);

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.role_authorizations
    ADD CONSTRAINT role_authorizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.role_authorizations
    ADD CONSTRAINT role_authorizations_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.role_authorizations
    ADD CONSTRAINT role_authorizations_tenant_id_role_id_authorization_id_key UNIQUE (tenant_id, role_id, authorization_id);

ALTER TABLE ONLY public.role_inclusions
    ADD CONSTRAINT role_inclusions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.role_inclusions
    ADD CONSTRAINT role_inclusions_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.role_inclusions
    ADD CONSTRAINT role_inclusions_tenant_id_role_id_included_role_id_key UNIQUE (tenant_id, role_id, included_role_id);

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.saved_reports
    ADD CONSTRAINT saved_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.saved_reports
    ADD CONSTRAINT saved_reports_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.scheduled_tasks
    ADD CONSTRAINT scheduled_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scheduled_tasks
    ADD CONSTRAINT scheduled_tasks_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.scim_operations
    ADD CONSTRAINT scim_operations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scim_operations
    ADD CONSTRAINT scim_operations_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.tagged_objects
    ADD CONSTRAINT tagged_objects_pkey PRIMARY KEY (tenant_id, resource, id);

ALTER TABLE ONLY public.tenant_managers
    ADD CONSTRAINT tenant_managers_email_key UNIQUE (email);

ALTER TABLE ONLY public.tenant_managers
    ADD CONSTRAINT tenant_managers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_email_key UNIQUE (tenant_id, email);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.workgroup_members
    ADD CONSTRAINT workgroup_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workgroup_members
    ADD CONSTRAINT workgroup_members_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.workgroup_members
    ADD CONSTRAINT workgroup_members_tenant_id_workgroup_id_identity_id_key UNIQUE (tenant_id, workgroup_id, identity_id);

ALTER TABLE ONLY public.workgroups
    ADD CONSTRAINT workgroups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workgroups
    ADD CONSTRAINT workgroups_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE INDEX access_approvals_inbox ON public.access_approvals USING btree (tenant_id, approver_identity_id, status);

CREATE INDEX access_approvals_item_step ON public.access_approvals USING btree (tenant_id, item_id, step_index, created_at);

CREATE INDEX access_notifications_inbox ON public.access_notifications USING btree (tenant_id, identity_id, created_at DESC);

CREATE INDEX access_request_items_authorization_ref ON public.access_request_items USING btree (tenant_id, target_authorization_id) WHERE (target_authorization_id IS NOT NULL);

CREATE INDEX access_request_items_identity ON public.access_request_items USING btree (tenant_id, identity_id, status);

CREATE INDEX access_request_items_request ON public.access_request_items USING btree (tenant_id, request_id);

CREATE INDEX access_request_items_role_ref ON public.access_request_items USING btree (tenant_id, target_role_id) WHERE (target_role_id IS NOT NULL);

CREATE INDEX access_request_items_target ON public.access_request_items USING btree (tenant_id, target_role_id, target_authorization_id);

CREATE INDEX access_requests_admin_created ON public.access_requests USING btree (tenant_id, created_at DESC, id DESC);

CREATE INDEX access_requests_admin_status ON public.access_requests USING btree (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX access_requests_requester ON public.access_requests USING btree (tenant_id, requester_identity_id, created_at DESC);

CREATE INDEX access_workflow_bindings_authorization_ref ON public.access_workflow_bindings USING btree (tenant_id, target_authorization_id) WHERE (target_authorization_id IS NOT NULL);

CREATE INDEX access_workflow_bindings_role_ref ON public.access_workflow_bindings USING btree (tenant_id, target_role_id) WHERE (target_role_id IS NOT NULL);

CREATE UNIQUE INDEX access_workflows_name ON public.access_workflows USING btree (tenant_id, lower(name));

CREATE INDEX account_authorizations_reverse ON public.account_authorizations USING btree (tenant_id, authorization_id);

CREATE INDEX accounts_application_type_idx ON public.accounts USING btree (tenant_id, application_id, account_type, username, id);

CREATE INDEX accounts_identity ON public.accounts USING btree (tenant_id, identity_id);

CREATE INDEX accounts_manual_correlation ON public.accounts USING btree (tenant_id, username, id) WHERE manually_correlated;

CREATE INDEX accounts_refresh_source ON public.accounts USING btree (tenant_id, identity_id, application_id, id);

CREATE INDEX aggregation_history ON public.aggregation_runs USING btree (tenant_id, application_id, created_at DESC);

CREATE UNIQUE INDEX aggregation_one_running ON public.aggregation_runs USING btree (tenant_id, application_id) WHERE (status = 'running'::text);

CREATE INDEX aggregation_task_due ON public.aggregation_tasks USING btree (status, next_attempt_at, lease_until);

CREATE UNIQUE INDEX aggregation_task_pending ON public.aggregation_tasks USING btree (tenant_id, application_id) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE UNIQUE INDEX applications_name ON public.applications USING btree (tenant_id, lower(name));

CREATE INDEX applications_request_catalog_page ON public.applications USING btree (tenant_id, lower(name) COLLATE "C", id);


CREATE INDEX auth_tokens_expiry ON public.auth_tokens USING btree (expires_at);

CREATE INDEX auth_tokens_parent ON public.auth_tokens USING btree (parent_hash) WHERE (parent_hash IS NOT NULL);

CREATE INDEX authorization_assignments_authorization ON public.authorization_assignments USING btree (tenant_id, authorization_id);

CREATE INDEX authorization_assignments_identity ON public.authorization_assignments USING btree (tenant_id, identity_id, status);

CREATE INDEX authorizations_application_type_idx ON public.authorizations USING btree (tenant_id, application_id, kind, name, id);

CREATE INDEX authorizations_name_trgm ON public.authorizations USING gin (name public.gin_trgm_ops);

CREATE INDEX authorizations_request_catalog_application ON public.authorizations USING btree (tenant_id, application_id, lower(name) COLLATE "C", id) WHERE (status = 'active'::text);

CREATE INDEX authorizations_request_catalog_page ON public.authorizations USING btree (tenant_id, lower(name) COLLATE "C", id) WHERE (status = 'active'::text);

CREATE INDEX authorizations_tenant_application_name_active ON public.authorizations USING btree (tenant_id, application_id, lower(name) text_pattern_ops, id) WHERE (status = 'active'::text);

CREATE INDEX authorizations_tenant_name_active ON public.authorizations USING btree (tenant_id, lower(name) text_pattern_ops, id) WHERE (status = 'active'::text);

CREATE INDEX certification_campaign_list ON public.certification_campaigns USING btree (tenant_id, created_at DESC);

CREATE INDEX certification_decision_author ON public.certification_items USING btree (tenant_id, decision_reviewer_id) WHERE (decision IS NOT NULL);

CREATE INDEX certification_items_authorization_ref ON public.certification_items USING btree (tenant_id, target_authorization_id) WHERE (target_authorization_id IS NOT NULL);

CREATE INDEX certification_items_role_ref ON public.certification_items USING btree (tenant_id, target_role_id) WHERE (target_role_id IS NOT NULL);

CREATE INDEX certification_reminders ON public.certification_items USING btree (tenant_id, next_reminder_at) WHERE (decision IS NULL);

CREATE INDEX certification_review_inbox ON public.certification_items USING btree (tenant_id, reviewer_identity_id, campaign_id);

CREATE INDEX certification_workgroup_inbox ON public.certification_items USING btree (tenant_id, reviewer_workgroup_id, campaign_id) WHERE (reviewer_workgroup_id IS NOT NULL);

CREATE INDEX dashboard_demo_history_window ON public.dashboard_demo_history USING btree (tenant_id, simulated_at);

CREATE INDEX duty_pending_grants ON public.access_request_items USING btree (tenant_id, identity_id, target_role_id, target_authorization_id) WHERE ((status = 'pending'::text) AND (action = 'grant'::text));

CREATE UNIQUE INDEX duty_scan_active ON public.duty_scans USING btree (tenant_id) WHERE (status <> 'succeeded'::text);

CREATE INDEX duty_target_auth_lookup ON public.duty_policy_targets USING btree (tenant_id, authorization_id, policy_id);

CREATE UNIQUE INDEX duty_target_authorizations ON public.duty_policy_targets USING btree (tenant_id, policy_id, side, authorization_id) WHERE (authorization_id IS NOT NULL);

CREATE INDEX duty_target_role_lookup ON public.duty_policy_targets USING btree (tenant_id, role_id, policy_id);

CREATE UNIQUE INDEX duty_target_roles ON public.duty_policy_targets USING btree (tenant_id, policy_id, side, role_id) WHERE (role_id IS NOT NULL);

CREATE INDEX duty_violations_page ON public.duty_violations USING btree (tenant_id, scan_id, id);

CREATE INDEX history_objects_label ON public.history_objects USING btree (tenant_id, entity_type, lower(label) text_pattern_ops, entity_id);

CREATE INDEX identities_manager ON public.identities USING btree (tenant_id, manager_id);

CREATE INDEX identities_owner_identity ON public.identities USING btree (tenant_id, owner_identity_id, id) WHERE (owner_identity_id IS NOT NULL);

CREATE INDEX identities_owner_workgroup ON public.identities USING btree (tenant_id, owner_workgroup_id, id) WHERE (owner_workgroup_id IS NOT NULL);

CREATE INDEX identities_refresh_page ON public.identities USING btree (tenant_id, kind, id) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX identity_ownership_pending ON public.identity_ownership_tasks USING btree (tenant_id, identity_id) WHERE (status = 'pending'::text);

CREATE INDEX identity_ownership_tasks_owner ON public.identity_ownership_tasks USING btree (tenant_id, previous_owner_id, status, id);

CREATE UNIQUE INDEX identity_refresh_one_active ON public.identity_refresh_tasks USING btree (tenant_id, identity_type) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE INDEX identity_refresh_pending ON public.identity_refresh_tasks USING btree (updated_at, id) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE INDEX identity_refresh_task_history ON public.identity_refresh_tasks USING btree (tenant_id, identity_type, created_at DESC);




CREATE INDEX manager_tokens_expiry ON public.manager_tokens USING btree (expires_at);

CREATE INDEX oauth_codes_expiry ON public.oauth_codes USING btree (expires_at);

CREATE INDEX oauth_tokens_client ON public.auth_tokens USING btree (tenant_id, oauth_client_id);

CREATE INDEX object_history_time ON ONLY public.object_history USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_0_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_0 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_object ON ONLY public.object_history USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_0_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_0 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_type ON ONLY public.object_history USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_0_tenant_id_entity_type_sequence_idx ON public.object_history_0 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_dashboard_window ON ONLY public.object_history USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_0_tenant_id_occurred_at_idx ON public.object_history_0 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_10_tenant_id_entity_type_entity_id_occurred__idx ON public.object_history_10 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_10_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_10 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_10_tenant_id_entity_type_sequence_idx ON public.object_history_10 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_10_tenant_id_occurred_at_idx ON public.object_history_10 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_11_tenant_id_entity_type_entity_id_occurred__idx ON public.object_history_11 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_11_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_11 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_11_tenant_id_entity_type_sequence_idx ON public.object_history_11 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_11_tenant_id_occurred_at_idx ON public.object_history_11 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_12_tenant_id_entity_type_entity_id_occurred__idx ON public.object_history_12 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_12_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_12 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_12_tenant_id_entity_type_sequence_idx ON public.object_history_12 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_12_tenant_id_occurred_at_idx ON public.object_history_12 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_13_tenant_id_entity_type_entity_id_occurred__idx ON public.object_history_13 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_13_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_13 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_13_tenant_id_entity_type_sequence_idx ON public.object_history_13 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_13_tenant_id_occurred_at_idx ON public.object_history_13 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_14_tenant_id_entity_type_entity_id_occurred__idx ON public.object_history_14 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_14_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_14 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_14_tenant_id_entity_type_sequence_idx ON public.object_history_14 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_14_tenant_id_occurred_at_idx ON public.object_history_14 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_15_tenant_id_entity_type_entity_id_occurred__idx ON public.object_history_15 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_15_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_15 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_15_tenant_id_entity_type_sequence_idx ON public.object_history_15 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_15_tenant_id_occurred_at_idx ON public.object_history_15 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_1_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_1 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_1_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_1 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_1_tenant_id_entity_type_sequence_idx ON public.object_history_1 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_1_tenant_id_occurred_at_idx ON public.object_history_1 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_2_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_2 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_2_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_2 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_2_tenant_id_entity_type_sequence_idx ON public.object_history_2 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_2_tenant_id_occurred_at_idx ON public.object_history_2 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_3_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_3 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_3_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_3 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_3_tenant_id_entity_type_sequence_idx ON public.object_history_3 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_3_tenant_id_occurred_at_idx ON public.object_history_3 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_4_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_4 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_4_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_4 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_4_tenant_id_entity_type_sequence_idx ON public.object_history_4 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_4_tenant_id_occurred_at_idx ON public.object_history_4 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_5_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_5 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_5_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_5 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_5_tenant_id_entity_type_sequence_idx ON public.object_history_5 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_5_tenant_id_occurred_at_idx ON public.object_history_5 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_6_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_6 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_6_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_6 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_6_tenant_id_entity_type_sequence_idx ON public.object_history_6 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_6_tenant_id_occurred_at_idx ON public.object_history_6 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_7_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_7 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_7_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_7 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_7_tenant_id_entity_type_sequence_idx ON public.object_history_7 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_7_tenant_id_occurred_at_idx ON public.object_history_7 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_8_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_8 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_8_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_8 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_8_tenant_id_entity_type_sequence_idx ON public.object_history_8 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_8_tenant_id_occurred_at_idx ON public.object_history_8 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_history_9_tenant_id_entity_type_entity_id_occurred_a_idx ON public.object_history_9 USING btree (tenant_id, entity_type, entity_id, occurred_at DESC, sequence DESC);

CREATE INDEX object_history_9_tenant_id_entity_type_entity_id_sequence_idx ON public.object_history_9 USING btree (tenant_id, entity_type, entity_id, sequence DESC);

CREATE INDEX object_history_9_tenant_id_entity_type_sequence_idx ON public.object_history_9 USING btree (tenant_id, entity_type, sequence DESC);

CREATE INDEX object_history_9_tenant_id_occurred_at_idx ON public.object_history_9 USING btree (tenant_id, occurred_at) WHERE (entity_type = ANY (ARRAY['identities'::text, 'accounts'::text]));

CREATE INDEX object_tag_lookup ON public.object_tag_assignments USING btree (tenant_id, tag_id, resource, object_id);

CREATE INDEX oidc_flows_expiry ON public.oidc_flows USING btree (expires_at);

CREATE UNIQUE INDEX platform_application_singleton ON public.applications USING btree (tenant_id) WHERE (connector_type = 'platform'::text);

CREATE UNIQUE INDEX platform_login_identity ON public.users USING btree (tenant_id, identity_id);

CREATE INDEX platform_membership_permission ON public.platform_memberships USING btree (tenant_id, permission_id, user_id);

CREATE INDEX platform_permission_capability ON public.platform_permissions USING btree (tenant_id, capability, id);

CREATE INDEX provisioning_application_history ON public.provisioning_operations USING btree (tenant_id, application_id, created_at DESC);

CREATE UNIQUE INDEX provisioning_certification_application_account_type ON public.provisioning_operations USING btree (tenant_id, certification_item_id, application_id, COALESCE((payload ->> 'accountType'::text), 'user'::text)) WHERE (certification_item_id IS NOT NULL);

CREATE INDEX provisioning_identity_history ON public.provisioning_operations USING btree (tenant_id, identity_id, created_at DESC) WHERE (identity_id IS NOT NULL);

CREATE INDEX provisioning_memberships_authorization ON public.provisioning_memberships USING btree (tenant_id, application_id, authorization_id);

CREATE INDEX provisioning_operations_due ON public.provisioning_operations USING btree (next_attempt_at, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'failed'::text]));

CREATE INDEX provisioning_operations_origin ON public.provisioning_operations USING btree (tenant_id, ((origin ->> 'type'::text)), ((origin ->> 'sourceId'::text)));

CREATE UNIQUE INDEX provisioning_request_application_account_type ON public.provisioning_operations USING btree (tenant_id, request_item_id, application_id, COALESCE((payload ->> 'accountType'::text), 'user'::text)) WHERE (request_item_id IS NOT NULL);

CREATE INDEX provisioning_verification_queue ON public.provisioning_operations USING btree (tenant_id, next_attempt_at) WHERE (fulfillment = 'awaiting_verification'::text);

CREATE INDEX role_assignment_tasks_due ON public.role_assignment_tasks USING btree (next_attempt_at);

CREATE INDEX role_assignments_identity ON public.role_assignments USING btree (tenant_id, identity_id, status);

CREATE INDEX role_assignments_role ON public.role_assignments USING btree (tenant_id, role_id);

CREATE INDEX role_authorizations_reverse ON public.role_authorizations USING btree (tenant_id, authorization_id);

CREATE INDEX role_inclusions_reverse ON public.role_inclusions USING btree (tenant_id, included_role_id);

CREATE INDEX roles_request_catalog_page ON public.roles USING btree (tenant_id, lower((name)::text) COLLATE "C", id) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX roles_tenant_name_unique ON public.roles USING btree (tenant_id, lower((name)::text));

CREATE INDEX saved_reports_owner ON public.saved_reports USING btree (tenant_id, owner_id, updated_at DESC);

CREATE INDEX saved_reports_shared ON public.saved_reports USING btree (tenant_id, updated_at DESC) WHERE (visibility = 'shared'::text);

CREATE INDEX scheduled_tasks_due ON public.scheduled_tasks USING btree (enabled, next_run_at) WHERE enabled;

CREATE UNIQUE INDEX scim_operation_external_id ON public.scim_operations USING btree (tenant_id, actor_id, resource_type, external_id) WHERE (external_id IS NOT NULL);

CREATE INDEX scim_operation_history ON public.scim_operations USING btree (tenant_id, actor_id, resource_type, created_at DESC, id);

CREATE UNIQUE INDEX tenants_name_unique ON public.tenants USING btree (lower((name)::text));

CREATE INDEX workgroup_members_identity_lookup ON public.workgroup_members USING btree (tenant_id, identity_id, workgroup_id);

CREATE UNIQUE INDEX workgroups_name ON public.workgroups USING btree (tenant_id, lower(name));

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_0_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_10_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_11_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_12_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_13_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_14_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_15_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_1_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_2_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_3_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_4_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_5_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_6_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_7_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_8_pkey;

ALTER INDEX public.history_subjects_pkey ATTACH PARTITION public.history_subjects_9_pkey;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_0_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_0_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_0_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_0_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_0_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_10_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_10_tenant_id_entity_type_entity_id_occurred__idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_10_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_10_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_10_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_11_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_11_tenant_id_entity_type_entity_id_occurred__idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_11_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_11_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_11_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_12_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_12_tenant_id_entity_type_entity_id_occurred__idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_12_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_12_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_12_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_13_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_13_tenant_id_entity_type_entity_id_occurred__idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_13_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_13_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_13_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_14_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_14_tenant_id_entity_type_entity_id_occurred__idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_14_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_14_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_14_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_15_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_15_tenant_id_entity_type_entity_id_occurred__idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_15_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_15_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_15_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_1_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_1_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_1_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_1_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_1_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_2_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_2_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_2_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_2_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_2_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_3_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_3_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_3_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_3_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_3_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_4_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_4_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_4_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_4_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_4_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_5_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_5_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_5_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_5_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_5_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_6_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_6_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_6_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_6_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_6_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_7_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_7_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_7_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_7_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_7_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_8_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_8_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_8_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_8_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_8_tenant_id_occurred_at_idx;

ALTER INDEX public.object_history_pkey ATTACH PARTITION public.object_history_9_pkey;

ALTER INDEX public.object_history_time ATTACH PARTITION public.object_history_9_tenant_id_entity_type_entity_id_occurred_a_idx;

ALTER INDEX public.object_history_object ATTACH PARTITION public.object_history_9_tenant_id_entity_type_entity_id_sequence_idx;

ALTER INDEX public.object_history_type ATTACH PARTITION public.object_history_9_tenant_id_entity_type_sequence_idx;

ALTER INDEX public.object_history_dashboard_window ATTACH PARTITION public.object_history_9_tenant_id_occurred_at_idx;

CREATE TRIGGER access_approvals_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_approvals FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_approvals_identity BEFORE UPDATE ON public.access_approvals FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER access_notifications_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_notifications FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_notifications_identity BEFORE UPDATE ON public.access_notifications FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER access_request_items_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_request_items FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_request_items_identity BEFORE UPDATE ON public.access_request_items FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER access_request_policies_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_request_policies FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_request_policies_identity BEFORE UPDATE ON public.access_request_policies FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER access_requests_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_requests FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_requests_identity BEFORE UPDATE ON public.access_requests FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER access_workflow_bindings_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_workflow_bindings FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_workflow_bindings_identity BEFORE UPDATE ON public.access_workflow_bindings FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER access_workflows_audit AFTER INSERT OR DELETE OR UPDATE ON public.access_workflows FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER access_workflows_identity BEFORE UPDATE ON public.access_workflows FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER account_authorizations_audit AFTER INSERT OR DELETE OR UPDATE ON public.account_authorizations FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER account_authorizations_identity BEFORE UPDATE ON public.account_authorizations FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER accounts_audit AFTER INSERT OR DELETE OR UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER accounts_identity BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER accounts_tag_registry AFTER INSERT OR DELETE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.track_taggable_object();

CREATE TRIGGER aggregation_runs_audit AFTER INSERT OR DELETE OR UPDATE ON public.aggregation_runs FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER aggregation_runs_identity BEFORE UPDATE ON public.aggregation_runs FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER aggregation_tasks_audit AFTER INSERT OR DELETE OR UPDATE ON public.aggregation_tasks FOR EACH ROW EXECUTE FUNCTION public.audit_aggregation_task();

CREATE TRIGGER aggregation_tasks_identity BEFORE UPDATE ON public.aggregation_tasks FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER application_secrets_audit AFTER INSERT OR DELETE OR UPDATE ON public.application_secrets FOR EACH ROW EXECUTE FUNCTION public.audit_application_secret();

CREATE TRIGGER application_secrets_identity BEFORE UPDATE ON public.application_secrets FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER applications_audit AFTER INSERT OR DELETE OR UPDATE ON public.applications FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER applications_identity BEFORE UPDATE ON public.applications FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER applications_platform_workgroups AFTER INSERT ON public.applications FOR EACH ROW EXECUTE FUNCTION public.initialize_platform_workgroup_entitlements();

CREATE TRIGGER applications_tag_registry AFTER INSERT OR DELETE ON public.applications FOR EACH ROW EXECUTE FUNCTION public.track_taggable_object();

CREATE TRIGGER audit_events_store INSTEAD OF INSERT ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.store_object_history();

CREATE TRIGGER auth_tokens_end_impersonation AFTER DELETE ON public.auth_tokens FOR EACH ROW EXECUTE FUNCTION public.end_impersonation();

CREATE TRIGGER authorization_assignments_audit AFTER INSERT OR DELETE OR UPDATE ON public.authorization_assignments FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER authorization_assignments_identity BEFORE UPDATE ON public.authorization_assignments FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER authorizations_audit AFTER INSERT OR DELETE OR UPDATE ON public.authorizations FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER authorizations_identity BEFORE UPDATE ON public.authorizations FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE CONSTRAINT TRIGGER authorizations_platform_admin AFTER INSERT OR DELETE OR UPDATE ON public.authorizations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.preserve_platform_administrator();

CREATE TRIGGER authorizations_platform_lock BEFORE INSERT OR DELETE OR UPDATE ON public.authorizations FOR EACH ROW EXECUTE FUNCTION public.lock_platform_administration();

CREATE TRIGGER certification_campaigns_audit AFTER INSERT OR DELETE OR UPDATE ON public.certification_campaigns FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER certification_campaigns_identity BEFORE UPDATE ON public.certification_campaigns FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER certification_evidence BEFORE DELETE OR UPDATE ON public.certification_items FOR EACH ROW EXECUTE FUNCTION public.protect_certification_evidence();

CREATE TRIGGER certification_items_audit AFTER INSERT OR DELETE OR UPDATE ON public.certification_items FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER certification_items_identity BEFORE UPDATE ON public.certification_items FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER duty_policies_audit AFTER INSERT OR DELETE OR UPDATE ON public.duty_policies FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER duty_policies_identity BEFORE UPDATE ON public.duty_policies FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER duty_policy_targets_audit AFTER INSERT OR DELETE OR UPDATE ON public.duty_policy_targets FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER duty_policy_targets_identity BEFORE UPDATE ON public.duty_policy_targets FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER duty_scans_audit AFTER INSERT OR DELETE OR UPDATE ON public.duty_scans FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER duty_scans_identity BEFORE UPDATE ON public.duty_scans FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER duty_violations_audit AFTER INSERT OR DELETE OR UPDATE ON public.duty_violations FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER duty_violations_identity BEFORE UPDATE ON public.duty_violations FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER external_identities_audit AFTER INSERT OR DELETE OR UPDATE ON public.external_identities FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identities_audit AFTER INSERT OR DELETE OR UPDATE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identities_enqueue_role_assignments AFTER INSERT OR UPDATE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.enqueue_identity_role_assignments();

CREATE TRIGGER identities_identity BEFORE UPDATE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER identities_lifecycle_provisioning AFTER UPDATE OF status ON public.identities FOR EACH ROW EXECUTE FUNCTION public.queue_identity_lifecycle_provisioning();

CREATE TRIGGER identities_oauth_revocation AFTER UPDATE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.revoke_oauth_subject_access();

CREATE CONSTRAINT TRIGGER identities_platform_admin AFTER INSERT OR DELETE OR UPDATE ON public.identities DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.preserve_platform_administrator();

CREATE TRIGGER identities_platform_lock BEFORE INSERT OR DELETE OR UPDATE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.lock_platform_administration();

CREATE TRIGGER identities_tag_registry AFTER INSERT OR DELETE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.track_taggable_object();

CREATE TRIGGER identities_track_ownership AFTER UPDATE OF status, owner_identity_id, owner_workgroup_id ON public.identities FOR EACH ROW EXECUTE FUNCTION public.track_identity_ownership();

CREATE TRIGGER identity_attribute_definitions_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_attribute_definitions FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identity_attribute_definitions_identity BEFORE UPDATE ON public.identity_attribute_definitions FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER identity_attribute_mappings_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_attribute_mappings FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identity_attribute_mappings_identity BEFORE UPDATE ON public.identity_attribute_mappings FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER identity_attribute_refresh_plans_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_attribute_refresh_plans FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identity_attribute_refresh_plans_identity BEFORE UPDATE ON public.identity_attribute_refresh_plans FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER identity_ownership_tasks_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_ownership_tasks FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identity_refresh_tasks_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_refresh_tasks FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identity_refresh_tasks_identity BEFORE UPDATE ON public.identity_refresh_tasks FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER identity_types_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_types FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER identity_types_identity BEFORE UPDATE ON public.identity_types FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER identity_types_key BEFORE UPDATE ON public.identity_types FOR EACH ROW EXECUTE FUNCTION public.protect_identity_type_key();

CREATE TRIGGER impersonation_sessions_audit AFTER INSERT OR UPDATE ON public.impersonation_sessions FOR EACH ROW EXECUTE FUNCTION public.capture_change();




CREATE TRIGGER oauth_client_audit AFTER INSERT OR UPDATE ON public.oauth_clients FOR EACH ROW EXECUTE FUNCTION public.audit_oauth_client();

CREATE TRIGGER oauth_client_identity BEFORE UPDATE ON public.oauth_clients FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER oauth_client_revocation AFTER UPDATE ON public.oauth_clients FOR EACH ROW EXECUTE FUNCTION public.revoke_oauth_client_tokens();

CREATE TRIGGER object_tag_assignments_audit AFTER INSERT OR DELETE OR UPDATE ON public.object_tag_assignments FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER object_tags_audit AFTER INSERT OR DELETE OR UPDATE ON public.object_tags FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER platform_account_schema BEFORE INSERT OR UPDATE OF account_schema ON public.applications FOR EACH ROW EXECUTE FUNCTION public.ensure_platform_account_schema();

CREATE TRIGGER platform_application_protection BEFORE DELETE OR UPDATE ON public.applications FOR EACH ROW EXECUTE FUNCTION public.protect_platform_application();

CREATE TRIGGER platform_identity_sessions AFTER UPDATE ON public.identities FOR EACH ROW EXECUTE FUNCTION public.invalidate_platform_identity_sessions();

CREATE TRIGGER platform_login_link BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.link_platform_login();

CREATE TRIGGER platform_login_sessions AFTER UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.invalidate_platform_login_sessions();

CREATE TRIGGER platform_memberships_audit AFTER INSERT OR DELETE OR UPDATE ON public.platform_memberships FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE CONSTRAINT TRIGGER platform_memberships_platform_admin AFTER INSERT OR DELETE OR UPDATE ON public.platform_memberships DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.preserve_platform_administrator();

CREATE TRIGGER platform_memberships_platform_lock BEFORE INSERT OR DELETE OR UPDATE ON public.platform_memberships FOR EACH ROW EXECUTE FUNCTION public.lock_platform_administration();

CREATE TRIGGER platform_permissions_audit AFTER INSERT OR DELETE OR UPDATE ON public.platform_permissions FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER platform_workgroup_entitlements_audit AFTER INSERT OR DELETE OR UPDATE ON public.platform_workgroup_entitlements FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER providers_audit AFTER INSERT OR DELETE OR UPDATE ON public.identity_providers FOR EACH ROW EXECUTE FUNCTION public.audit_identity_provider();

CREATE TRIGGER providers_identity BEFORE UPDATE ON public.identity_providers FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER provisioning_account_type BEFORE UPDATE ON public.provisioning_operations FOR EACH ROW EXECUTE FUNCTION public.protect_provisioning_account_type();

CREATE TRIGGER provisioning_memberships_audit AFTER INSERT OR DELETE OR UPDATE ON public.provisioning_memberships FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER provisioning_memberships_identity BEFORE UPDATE ON public.provisioning_memberships FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER provisioning_operations_audit AFTER INSERT OR DELETE OR UPDATE ON public.provisioning_operations FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER provisioning_operations_identity BEFORE UPDATE ON public.provisioning_operations FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER provisioning_operations_origin BEFORE INSERT OR UPDATE ON public.provisioning_operations FOR EACH ROW EXECUTE FUNCTION public.protect_provisioning_origin();

CREATE TRIGGER role_assignment_identity_type BEFORE INSERT OR UPDATE OF role_id, identity_id, status ON public.role_assignments FOR EACH ROW EXECUTE FUNCTION public.check_role_identity_type();

CREATE TRIGGER role_assignments_audit AFTER INSERT OR DELETE OR UPDATE ON public.role_assignments FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER role_assignments_identity BEFORE UPDATE ON public.role_assignments FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER role_authorizations_audit AFTER INSERT OR DELETE OR UPDATE ON public.role_authorizations FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER role_authorizations_identity BEFORE UPDATE ON public.role_authorizations FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER role_hierarchy_acyclic BEFORE INSERT OR UPDATE ON public.role_inclusions FOR EACH ROW EXECUTE FUNCTION public.check_role_hierarchy();


CREATE TRIGGER role_inclusions_audit AFTER INSERT OR DELETE OR UPDATE ON public.role_inclusions FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER role_inclusions_identity BEFORE UPDATE ON public.role_inclusions FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER roles_audit AFTER INSERT OR DELETE OR UPDATE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER roles_enqueue_assignments AFTER INSERT OR UPDATE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.enqueue_role_assignment();

CREATE TRIGGER roles_identity BEFORE UPDATE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER roles_tag_registry AFTER INSERT OR DELETE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.track_taggable_object();

CREATE TRIGGER saved_reports_audit AFTER INSERT OR DELETE OR UPDATE ON public.saved_reports FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER saved_reports_identity BEFORE UPDATE ON public.saved_reports FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER scheduled_tasks_audit AFTER INSERT OR DELETE OR UPDATE ON public.scheduled_tasks FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER scheduled_tasks_identity BEFORE UPDATE ON public.scheduled_tasks FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER scim_operations_audit AFTER INSERT OR DELETE OR UPDATE ON public.scim_operations FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER scim_operations_identity BEFORE UPDATE ON public.scim_operations FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER tenants_audit AFTER INSERT OR DELETE OR UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER tenants_identity_type AFTER INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.seed_identity_type();

CREATE TRIGGER users_audit AFTER INSERT OR DELETE OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER users_oauth_revocation AFTER UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.revoke_oauth_subject_access();

CREATE CONSTRAINT TRIGGER users_platform_admin AFTER INSERT OR DELETE OR UPDATE ON public.users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.preserve_platform_administrator();

CREATE TRIGGER users_platform_lock BEFORE INSERT OR DELETE OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.lock_platform_administration();

CREATE TRIGGER workgroup_members_audit AFTER INSERT OR DELETE OR UPDATE ON public.workgroup_members FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER workgroup_members_identity BEFORE UPDATE ON public.workgroup_members FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER workgroups_audit AFTER INSERT OR DELETE OR UPDATE ON public.workgroups FOR EACH ROW EXECUTE FUNCTION public.capture_change();

CREATE TRIGGER workgroups_identity BEFORE UPDATE ON public.workgroups FOR EACH ROW EXECUTE FUNCTION public.protect_record_identity();

CREATE TRIGGER workgroups_platform_entitlement AFTER INSERT OR UPDATE OF name, description ON public.workgroups FOR EACH ROW EXECUTE FUNCTION public.sync_platform_workgroup_entitlement();

CREATE TRIGGER workgroups_retire_platform_entitlement BEFORE DELETE ON public.workgroups FOR EACH ROW EXECUTE FUNCTION public.sync_platform_workgroup_entitlement();

CREATE TRIGGER workgroups_tag_registry AFTER INSERT OR DELETE ON public.workgroups FOR EACH ROW EXECUTE FUNCTION public.track_taggable_object();

ALTER TABLE ONLY public.access_approvals
    ADD CONSTRAINT access_approvals_tenant_id_approver_identity_id_fkey FOREIGN KEY (tenant_id, approver_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_approvals
    ADD CONSTRAINT access_approvals_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_approvals
    ADD CONSTRAINT access_approvals_tenant_id_item_id_fkey FOREIGN KEY (tenant_id, item_id) REFERENCES public.access_request_items(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_notifications
    ADD CONSTRAINT access_notifications_tenant_id_certification_item_id_fkey FOREIGN KEY (tenant_id, certification_item_id) REFERENCES public.certification_items(tenant_id, id);

ALTER TABLE ONLY public.access_notifications
    ADD CONSTRAINT access_notifications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_notifications
    ADD CONSTRAINT access_notifications_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_notifications
    ADD CONSTRAINT access_notifications_tenant_id_item_id_fkey FOREIGN KEY (tenant_id, item_id) REFERENCES public.access_request_items(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_authorization_fk FOREIGN KEY (tenant_id, target_authorization_id) REFERENCES public.authorizations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_role_fk FOREIGN KEY (tenant_id, target_role_id) REFERENCES public.roles(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_tenant_id_request_id_fkey FOREIGN KEY (tenant_id, request_id) REFERENCES public.access_requests(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_items
    ADD CONSTRAINT access_request_items_tenant_id_workflow_id_fkey FOREIGN KEY (tenant_id, workflow_id) REFERENCES public.access_workflows(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_request_policies
    ADD CONSTRAINT access_request_policies_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_tenant_id_requester_identity_id_fkey FOREIGN KEY (tenant_id, requester_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_authorization_fk FOREIGN KEY (tenant_id, target_authorization_id) REFERENCES public.authorizations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_role_fk FOREIGN KEY (tenant_id, target_role_id) REFERENCES public.roles(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_workflow_bindings
    ADD CONSTRAINT access_workflow_bindings_tenant_id_workflow_id_fkey FOREIGN KEY (tenant_id, workflow_id) REFERENCES public.access_workflows(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.access_workflows
    ADD CONSTRAINT access_workflows_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.account_authorizations
    ADD CONSTRAINT account_authorizations_tenant_id_application_id_account_id_fkey FOREIGN KEY (tenant_id, application_id, account_id) REFERENCES public.accounts(tenant_id, application_id, id);

ALTER TABLE ONLY public.account_authorizations
    ADD CONSTRAINT account_authorizations_tenant_id_application_id_authorizat_fkey FOREIGN KEY (tenant_id, application_id, authorization_id) REFERENCES public.authorizations(tenant_id, application_id, id);

ALTER TABLE ONLY public.account_authorizations
    ADD CONSTRAINT account_authorizations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.account_observations
    ADD CONSTRAINT account_observations_tenant_id_account_id_fkey FOREIGN KEY (tenant_id, account_id) REFERENCES public.accounts(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.aggregation_runs
    ADD CONSTRAINT aggregation_runs_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.aggregation_tasks
    ADD CONSTRAINT aggregation_tasks_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.aggregation_tasks
    ADD CONSTRAINT aggregation_tasks_tenant_id_run_id_fkey FOREIGN KEY (tenant_id, run_id) REFERENCES public.aggregation_runs(tenant_id, id);

ALTER TABLE ONLY public.application_secrets
    ADD CONSTRAINT application_secrets_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_owner_identity_fk FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_owner_workgroup_fk FOREIGN KEY (tenant_id, owner_workgroup_id) REFERENCES public.workgroups(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_tenant_id_owner_identity_id_fkey FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_parent_hash_fkey FOREIGN KEY (parent_hash) REFERENCES public.auth_tokens(hash) ON DELETE CASCADE;

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_tenant_id_impersonation_id_fkey FOREIGN KEY (tenant_id, impersonation_id) REFERENCES public.impersonation_sessions(tenant_id, id);

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_tenant_id_impersonator_user_id_fkey FOREIGN KEY (tenant_id, impersonator_user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_tenant_id_oauth_client_id_fkey FOREIGN KEY (tenant_id, oauth_client_id) REFERENCES public.oauth_clients(tenant_id, id);

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.authorization_assignments
    ADD CONSTRAINT authorization_assignments_tenant_id_authorization_id_fkey FOREIGN KEY (tenant_id, authorization_id) REFERENCES public.authorizations(tenant_id, id);

ALTER TABLE ONLY public.authorization_assignments
    ADD CONSTRAINT authorization_assignments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.authorization_assignments
    ADD CONSTRAINT authorization_assignments_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_owner_identity_fk FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_owner_workgroup_fk FOREIGN KEY (tenant_id, owner_workgroup_id) REFERENCES public.workgroups(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.authorizations
    ADD CONSTRAINT authorizations_tenant_id_owner_identity_id_fkey FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_tenant_id_closed_by_fkey FOREIGN KEY (tenant_id, closed_by) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.certification_campaigns
    ADD CONSTRAINT certification_campaigns_tenant_id_identity_type_fkey FOREIGN KEY (tenant_id, identity_type) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_authorization_fk FOREIGN KEY (tenant_id, target_authorization_id) REFERENCES public.authorizations(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_role_fk FOREIGN KEY (tenant_id, target_role_id) REFERENCES public.roles(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_campaign_id_fkey FOREIGN KEY (tenant_id, campaign_id) REFERENCES public.certification_campaigns(tenant_id, id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_decided_by_fkey FOREIGN KEY (tenant_id, decided_by) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_decision_reviewer_id_fkey FOREIGN KEY (tenant_id, decision_reviewer_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_items_tenant_id_reviewer_identity_id_fkey FOREIGN KEY (tenant_id, reviewer_identity_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.certification_items
    ADD CONSTRAINT certification_reviewer_workgroup_fk FOREIGN KEY (tenant_id, reviewer_workgroup_id) REFERENCES public.workgroups(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.dashboard_demo_history
    ADD CONSTRAINT dashboard_demo_history_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.dashboard_demo_history
    ADD CONSTRAINT dashboard_demo_history_tenant_id_sequence_fkey FOREIGN KEY (tenant_id, sequence) REFERENCES public.object_history(tenant_id, sequence);

ALTER TABLE ONLY public.duty_policies
    ADD CONSTRAINT duty_policies_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.duty_policy_targets
    ADD CONSTRAINT duty_policy_targets_tenant_id_authorization_id_fkey FOREIGN KEY (tenant_id, authorization_id) REFERENCES public.authorizations(tenant_id, id);

ALTER TABLE ONLY public.duty_policy_targets
    ADD CONSTRAINT duty_policy_targets_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.duty_policy_targets
    ADD CONSTRAINT duty_policy_targets_tenant_id_policy_id_fkey FOREIGN KEY (tenant_id, policy_id) REFERENCES public.duty_policies(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.duty_policy_targets
    ADD CONSTRAINT duty_policy_targets_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id);

ALTER TABLE ONLY public.duty_scans
    ADD CONSTRAINT duty_scans_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_tenant_id_policy_id_fkey FOREIGN KEY (tenant_id, policy_id) REFERENCES public.duty_policies(tenant_id, id);

ALTER TABLE ONLY public.duty_violations
    ADD CONSTRAINT duty_violations_tenant_id_scan_id_fkey FOREIGN KEY (tenant_id, scan_id) REFERENCES public.duty_scans(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.external_identities
    ADD CONSTRAINT external_identities_tenant_id_provider_id_fkey FOREIGN KEY (tenant_id, provider_id) REFERENCES public.identity_providers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.external_identities
    ADD CONSTRAINT external_identities_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.governance_metric_collection
    ADD CONSTRAINT governance_metric_collection_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.governance_metric_snapshots
    ADD CONSTRAINT governance_metric_snapshots_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.history_change_sets
    ADD CONSTRAINT history_change_sets_tenant_id_oauth_client_id_fkey FOREIGN KEY (tenant_id, oauth_client_id) REFERENCES public.oauth_clients(tenant_id, id);

ALTER TABLE ONLY public.history_objects
    ADD CONSTRAINT history_objects_tenant_id_latest_sequence_fkey FOREIGN KEY (tenant_id, latest_sequence) REFERENCES public.object_history(tenant_id, sequence);

ALTER TABLE public.history_subjects
    ADD CONSTRAINT history_subjects_tenant_id_sequence_fkey FOREIGN KEY (tenant_id, sequence) REFERENCES public.object_history(tenant_id, sequence);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_tenant_id_manager_id_fkey FOREIGN KEY (tenant_id, manager_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_type_fk FOREIGN KEY (tenant_id, kind) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.identity_attribute_definitions
    ADD CONSTRAINT identity_attribute_definitions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.identity_attribute_definitions
    ADD CONSTRAINT identity_attribute_definitions_tenant_id_identity_type_fkey FOREIGN KEY (tenant_id, identity_type) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.identity_attribute_mappings
    ADD CONSTRAINT identity_attribute_mappings_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.identity_attribute_mappings
    ADD CONSTRAINT identity_attribute_mappings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.identity_attribute_mappings
    ADD CONSTRAINT identity_attribute_mappings_tenant_id_identity_type_fkey FOREIGN KEY (tenant_id, identity_type) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.identity_attribute_refresh_plans
    ADD CONSTRAINT identity_attribute_refresh_plans_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.identity_attribute_refresh_plans
    ADD CONSTRAINT identity_attribute_refresh_plans_tenant_id_identity_type_fkey FOREIGN KEY (tenant_id, identity_type) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identity_owner_identity_fk FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identity_owner_workgroup_fk FOREIGN KEY (tenant_id, owner_workgroup_id) REFERENCES public.workgroups(tenant_id, id);

ALTER TABLE ONLY public.identity_ownership_tasks
    ADD CONSTRAINT identity_ownership_tasks_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.identity_ownership_tasks
    ADD CONSTRAINT identity_ownership_tasks_tenant_id_previous_owner_id_fkey FOREIGN KEY (tenant_id, previous_owner_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.identity_providers
    ADD CONSTRAINT identity_providers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.identity_refresh_tasks
    ADD CONSTRAINT identity_refresh_tasks_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.identity_refresh_tasks
    ADD CONSTRAINT identity_refresh_tasks_tenant_id_identity_type_fkey FOREIGN KEY (tenant_id, identity_type) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.identity_types
    ADD CONSTRAINT identity_types_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.impersonation_sessions
    ADD CONSTRAINT impersonation_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.impersonation_sessions
    ADD CONSTRAINT impersonation_sessions_tenant_id_impersonator_user_id_fkey FOREIGN KEY (tenant_id, impersonator_user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.impersonation_sessions
    ADD CONSTRAINT impersonation_sessions_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);








ALTER TABLE ONLY public.managed_tenants
    ADD CONSTRAINT managed_tenants_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.tenant_managers(id);

ALTER TABLE ONLY public.managed_tenants
    ADD CONSTRAINT managed_tenants_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.managed_tenants
    ADD CONSTRAINT managed_tenants_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.manager_tokens
    ADD CONSTRAINT manager_tokens_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.tenant_managers(id);

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.oauth_codes
    ADD CONSTRAINT oauth_codes_tenant_id_client_id_fkey FOREIGN KEY (tenant_id, client_id) REFERENCES public.oauth_clients(tenant_id, id);

ALTER TABLE ONLY public.oauth_codes
    ADD CONSTRAINT oauth_codes_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE public.object_history
    ADD CONSTRAINT object_history_entity_type_fkey FOREIGN KEY (entity_type) REFERENCES public.history_types(name);

ALTER TABLE public.object_history
    ADD CONSTRAINT object_history_tenant_id_previous_sequence_fkey FOREIGN KEY (tenant_id, previous_sequence) REFERENCES public.object_history(tenant_id, sequence);

ALTER TABLE public.object_history
    ADD CONSTRAINT object_history_tenant_id_transaction_id_fkey FOREIGN KEY (tenant_id, transaction_id) REFERENCES public.history_change_sets(tenant_id, transaction_id);

ALTER TABLE ONLY public.object_tag_assignments
    ADD CONSTRAINT object_tag_assignments_tenant_id_resource_object_id_fkey FOREIGN KEY (tenant_id, resource, object_id) REFERENCES public.tagged_objects(tenant_id, resource, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.object_tag_assignments
    ADD CONSTRAINT object_tag_assignments_tenant_id_tag_id_fkey FOREIGN KEY (tenant_id, tag_id) REFERENCES public.object_tags(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.object_tags
    ADD CONSTRAINT object_tags_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.oidc_flows
    ADD CONSTRAINT oidc_flows_tenant_id_linking_user_id_fkey FOREIGN KEY (tenant_id, linking_user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.oidc_flows
    ADD CONSTRAINT oidc_flows_tenant_id_provider_id_fkey FOREIGN KEY (tenant_id, provider_id) REFERENCES public.identity_providers(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.platform_memberships
    ADD CONSTRAINT platform_memberships_tenant_id_permission_id_fkey FOREIGN KEY (tenant_id, permission_id) REFERENCES public.platform_permissions(tenant_id, id);

ALTER TABLE ONLY public.platform_memberships
    ADD CONSTRAINT platform_memberships_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.platform_permissions
    ADD CONSTRAINT platform_permissions_tenant_id_id_fkey FOREIGN KEY (tenant_id, id) REFERENCES public.authorizations(tenant_id, id);

ALTER TABLE ONLY public.platform_permissions
    ADD CONSTRAINT platform_permissions_tenant_id_resource_object_id_fkey FOREIGN KEY (tenant_id, resource, object_id) REFERENCES public.tagged_objects(tenant_id, resource, id);

ALTER TABLE ONLY public.platform_permissions
    ADD CONSTRAINT platform_permissions_tenant_id_tag_id_fkey FOREIGN KEY (tenant_id, tag_id) REFERENCES public.object_tags(tenant_id, id);

ALTER TABLE ONLY public.platform_workgroup_entitlements
    ADD CONSTRAINT platform_workgroup_entitlements_tenant_id_authorization_id_fkey FOREIGN KEY (tenant_id, authorization_id) REFERENCES public.authorizations(tenant_id, id);

ALTER TABLE ONLY public.platform_workgroup_entitlements
    ADD CONSTRAINT platform_workgroup_entitlements_tenant_id_workgroup_id_fkey FOREIGN KEY (tenant_id, workgroup_id) REFERENCES public.workgroups(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.provisioning_memberships
    ADD CONSTRAINT provisioning_memberships_tenant_id_application_id_account__fkey FOREIGN KEY (tenant_id, application_id, account_id) REFERENCES public.accounts(tenant_id, application_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.provisioning_memberships
    ADD CONSTRAINT provisioning_memberships_tenant_id_application_id_authoriz_fkey FOREIGN KEY (tenant_id, application_id, authorization_id) REFERENCES public.authorizations(tenant_id, application_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_application_id_account_i_fkey FOREIGN KEY (tenant_id, application_id, account_id) REFERENCES public.accounts(tenant_id, application_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_certification_item_id_fkey FOREIGN KEY (tenant_id, certification_item_id) REFERENCES public.certification_items(tenant_id, id);

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_owner_identity_id_fkey FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_owner_workgroup_id_fkey FOREIGN KEY (tenant_id, owner_workgroup_id) REFERENCES public.workgroups(tenant_id, id);

ALTER TABLE ONLY public.provisioning_operations
    ADD CONSTRAINT provisioning_operations_tenant_id_request_item_id_fkey FOREIGN KEY (tenant_id, request_item_id) REFERENCES public.access_request_items(tenant_id, id);

ALTER TABLE ONLY public.role_assignment_tasks
    ADD CONSTRAINT role_assignment_tasks_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id);

ALTER TABLE ONLY public.role_authorizations
    ADD CONSTRAINT role_authorizations_tenant_id_authorization_id_fkey FOREIGN KEY (tenant_id, authorization_id) REFERENCES public.authorizations(tenant_id, id);

ALTER TABLE ONLY public.role_authorizations
    ADD CONSTRAINT role_authorizations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.role_authorizations
    ADD CONSTRAINT role_authorizations_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id);

ALTER TABLE ONLY public.role_inclusions
    ADD CONSTRAINT role_inclusions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.role_inclusions
    ADD CONSTRAINT role_inclusions_tenant_id_included_role_id_fkey FOREIGN KEY (tenant_id, included_role_id) REFERENCES public.roles(tenant_id, id);

ALTER TABLE ONLY public.role_inclusions
    ADD CONSTRAINT role_inclusions_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id);

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_owner_fk FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_owner_identity_fk FOREIGN KEY (tenant_id, owner_identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_owner_workgroup_fk FOREIGN KEY (tenant_id, owner_workgroup_id) REFERENCES public.workgroups(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.saved_reports
    ADD CONSTRAINT saved_reports_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.saved_reports
    ADD CONSTRAINT saved_reports_tenant_id_owner_id_fkey FOREIGN KEY (tenant_id, owner_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scheduled_tasks
    ADD CONSTRAINT scheduled_tasks_tenant_id_application_id_fkey FOREIGN KEY (tenant_id, application_id) REFERENCES public.applications(tenant_id, id);

ALTER TABLE ONLY public.scheduled_tasks
    ADD CONSTRAINT scheduled_tasks_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.scheduled_tasks
    ADD CONSTRAINT scheduled_tasks_tenant_id_identity_type_fkey FOREIGN KEY (tenant_id, identity_type) REFERENCES public.identity_types(tenant_id, key);

ALTER TABLE ONLY public.scim_operations
    ADD CONSTRAINT scim_operations_tenant_id_actor_id_fkey FOREIGN KEY (tenant_id, actor_id) REFERENCES public.users(tenant_id, id);

ALTER TABLE ONLY public.scim_operations
    ADD CONSTRAINT scim_operations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.tagged_objects
    ADD CONSTRAINT tagged_objects_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id);

ALTER TABLE ONLY public.workgroup_members
    ADD CONSTRAINT workgroup_members_tenant_id_identity_id_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES public.identities(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workgroup_members
    ADD CONSTRAINT workgroup_members_tenant_id_workgroup_id_fkey FOREIGN KEY (tenant_id, workgroup_id) REFERENCES public.workgroups(tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workgroups
    ADD CONSTRAINT workgroups_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

ALTER TABLE public.access_approvals ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_approvals_tenant ON public.access_approvals USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.access_notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_notifications_tenant ON public.access_notifications USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.access_request_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_request_items_tenant ON public.access_request_items USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.access_request_policies ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_request_policies_tenant ON public.access_request_policies USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.access_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_requests_tenant ON public.access_requests USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.access_workflow_bindings ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_workflow_bindings_tenant ON public.access_workflow_bindings USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.access_workflows ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_workflows_tenant ON public.access_workflows USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.account_authorizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY account_authorizations_tenant ON public.account_authorizations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

CREATE POLICY account_observation_tenant ON public.account_observations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.account_observations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

CREATE POLICY accounts_tenant ON public.accounts USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.aggregation_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY aggregation_runs_tenant ON public.aggregation_runs USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.aggregation_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY aggregation_tasks_tenant ON public.aggregation_tasks USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.application_secrets ENABLE ROW LEVEL SECURITY;

CREATE POLICY application_secrets_tenant ON public.application_secrets USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY applications_tenant ON public.applications USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));


ALTER TABLE public.auth_tokens ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.authorization_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY authorization_assignments_tenant ON public.authorization_assignments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.authorizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY authorizations_tenant ON public.authorizations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.certification_campaigns ENABLE ROW LEVEL SECURITY;

CREATE POLICY certification_campaigns_tenant ON public.certification_campaigns USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.certification_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY certification_items_tenant ON public.certification_items USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.dashboard_demo_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY dashboard_demo_history_tenant ON public.dashboard_demo_history USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.duty_policies ENABLE ROW LEVEL SECURITY;

CREATE POLICY duty_policies_tenant ON public.duty_policies USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.duty_policy_targets ENABLE ROW LEVEL SECURITY;

CREATE POLICY duty_policy_targets_tenant ON public.duty_policy_targets USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.duty_scans ENABLE ROW LEVEL SECURITY;

CREATE POLICY duty_scans_tenant ON public.duty_scans USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.duty_violations ENABLE ROW LEVEL SECURITY;

CREATE POLICY duty_violations_tenant ON public.duty_violations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.external_identities ENABLE ROW LEVEL SECURITY;

CREATE POLICY external_identities_tenant ON public.external_identities USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.governance_metric_collection ENABLE ROW LEVEL SECURITY;

CREATE POLICY governance_metric_collection_tenant ON public.governance_metric_collection USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.governance_metric_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY governance_metric_snapshots_tenant ON public.governance_metric_snapshots USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.history_change_sets ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.history_objects ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.history_subjects ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.identities ENABLE ROW LEVEL SECURITY;

CREATE POLICY identities_tenant ON public.identities USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_attribute_definitions ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_attribute_definitions_tenant ON public.identity_attribute_definitions USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_attribute_mappings ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_attribute_mappings_tenant ON public.identity_attribute_mappings USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_attribute_refresh_plans ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_attribute_refresh_plans_tenant ON public.identity_attribute_refresh_plans USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_ownership_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_ownership_tasks_tenant ON public.identity_ownership_tasks USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_providers ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_providers_tenant ON public.identity_providers USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_refresh_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_refresh_tasks_tenant ON public.identity_refresh_tasks USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.identity_types ENABLE ROW LEVEL SECURITY;

CREATE POLICY identity_types_tenant ON public.identity_types USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.impersonation_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY impersonation_tenant ON public.impersonation_sessions USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));








ALTER TABLE public.managed_tenants ENABLE ROW LEVEL SECURITY;

CREATE POLICY managed_tenants_tenant ON public.managed_tenants USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.oauth_clients ENABLE ROW LEVEL SECURITY;

CREATE POLICY oauth_clients_tenant ON public.oauth_clients USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.oauth_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY oauth_codes_tenant ON public.oauth_codes USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.object_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.object_tag_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY object_tag_assignments_tenant ON public.object_tag_assignments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.object_tags ENABLE ROW LEVEL SECURITY;

CREATE POLICY object_tags_tenant ON public.object_tags USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.oidc_flows ENABLE ROW LEVEL SECURITY;

CREATE POLICY oidc_flows_tenant ON public.oidc_flows USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.platform_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_memberships_tenant ON public.platform_memberships USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.platform_permissions ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_permissions_tenant ON public.platform_permissions USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.platform_workgroup_entitlements ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_workgroup_entitlements_tenant ON public.platform_workgroup_entitlements USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.provisioning_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY provisioning_memberships_tenant ON public.provisioning_memberships USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.provisioning_operations ENABLE ROW LEVEL SECURITY;

CREATE POLICY provisioning_operations_tenant ON public.provisioning_operations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.role_assignment_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY role_assignment_tasks_tenant ON public.role_assignment_tasks USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.role_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY role_assignments_tenant ON public.role_assignments USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.role_authorizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY role_authorizations_tenant ON public.role_authorizations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.role_inclusions ENABLE ROW LEVEL SECURITY;

CREATE POLICY role_inclusions_tenant ON public.role_inclusions USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;

CREATE POLICY roles_tenant ON public.roles USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.saved_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY saved_reports_tenant ON public.saved_reports USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.scheduled_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY scheduled_tasks_tenant ON public.scheduled_tasks USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.scim_operations ENABLE ROW LEVEL SECURITY;

CREATE POLICY scim_operations_tenant ON public.scim_operations USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.tagged_objects ENABLE ROW LEVEL SECURITY;

CREATE POLICY tagged_objects_tenant ON public.tagged_objects USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

CREATE POLICY tenant_history ON public.history_change_sets FOR SELECT USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

CREATE POLICY tenant_history ON public.history_objects FOR SELECT USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

CREATE POLICY tenant_history ON public.history_subjects FOR SELECT USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

CREATE POLICY tenant_history ON public.object_history FOR SELECT USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenants_self ON public.tenants FOR SELECT USING ((id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

CREATE POLICY tokens_tenant ON public.auth_tokens USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_tenant ON public.users USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.workgroup_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY workgroup_members_tenant ON public.workgroup_members USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

ALTER TABLE public.workgroups ENABLE ROW LEVEL SECURITY;

CREATE POLICY workgroups_tenant ON public.workgroups USING ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid));

REVOKE ALL ON FUNCTION public.audit_aggregation_task() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.audit_application_secret() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.audit_identity_provider() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.audit_oauth_client() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.capture_change() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.claim_due_scheduled_tasks() FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_due_scheduled_tasks() TO identitybox_app;

REVOKE ALL ON FUNCTION public.claim_identity_refresh_batch() FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_identity_refresh_batch() TO identitybox_app;

REVOKE ALL ON FUNCTION public.development_tenants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.development_tenants() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_access_notification_tenants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_access_notification_tenants() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_aggregation_task_tenants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_aggregation_task_tenants() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_certification_tenants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_certification_tenants() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_duty_scans() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_duty_scans() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_governance_metric_tenants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_governance_metric_tenants() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_provisioning_tenants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_provisioning_tenants() TO identitybox_app;

REVOKE ALL ON FUNCTION public.due_role_assignment_tasks() FROM PUBLIC;
GRANT ALL ON FUNCTION public.due_role_assignment_tasks() TO identitybox_app;

REVOKE ALL ON FUNCTION public.initialize_platform_application(t uuid, administrator uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.manager_tenants(h text, n text, page_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.manager_tenants(h text, n text, page_offset integer) TO identitybox_app;

REVOKE ALL ON FUNCTION public.onboard_identity_login(t uuid, person uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.onboard_identity_login(t uuid, person uuid) TO identitybox_app;

REVOKE ALL ON FUNCTION public.seed_identity_type() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.store_object_history() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.track_taggable_object() FROM PUBLIC;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_approvals TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_notifications TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_request_items TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_request_policies TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_requests TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_workflow_bindings TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.access_workflows TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_authorizations TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_observations TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.accounts TO identitybox_app;

GRANT SELECT ON TABLE public.accounts_with_observation TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.aggregation_runs TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.aggregation_tasks TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.application_secrets TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.applications TO identitybox_app;


GRANT SELECT ON TABLE public.history_change_sets TO identitybox_app;

GRANT SELECT ON TABLE public.object_history TO identitybox_app;

GRANT SELECT ON TABLE public.audit_events TO identitybox_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.auth_tokens TO identitybox_app;

GRANT INSERT(oauth_client_id) ON TABLE public.auth_tokens TO identitybox_app;

GRANT INSERT(oauth_grant) ON TABLE public.auth_tokens TO identitybox_app;

GRANT INSERT(resource) ON TABLE public.auth_tokens TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.authorization_assignments TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.authorizations TO identitybox_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.certification_campaigns TO identitybox_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.certification_items TO identitybox_app;

GRANT SELECT,INSERT ON TABLE public.dashboard_demo_history TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.duty_policies TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.duty_policy_targets TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.duty_scans TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.duty_violations TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.external_identities TO identitybox_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.governance_metric_collection TO identitybox_app;

GRANT SELECT,INSERT ON TABLE public.governance_metric_snapshots TO identitybox_app;

GRANT SELECT ON TABLE public.history_objects TO identitybox_app;

GRANT SELECT ON TABLE public.history_subjects TO identitybox_app;

GRANT SELECT ON TABLE public.history_types TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identities TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_attribute_definitions TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_attribute_mappings TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_attribute_refresh_plans TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_ownership_tasks TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_providers TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_refresh_tasks TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.identity_types TO identitybox_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.impersonation_sessions TO identitybox_app;




GRANT SELECT ON TABLE public.managed_tenants TO identitybox_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.manager_oauth TO identitybox_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.manager_tokens TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_clients TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_codes TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.object_tag_assignments TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.object_tags TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oidc_flows TO identitybox_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.platform_memberships TO identitybox_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.platform_permissions TO identitybox_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.platform_workgroup_entitlements TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.provisioning_memberships TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.provisioning_operations TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.role_assignment_tasks TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.role_assignments TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.role_authorizations TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.role_inclusions TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.roles TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.saved_reports TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.scheduled_tasks TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.scim_operations TO identitybox_app;

GRANT SELECT ON TABLE public.tagged_objects TO identitybox_app;

GRANT SELECT,INSERT ON TABLE public.tenant_managers TO identitybox_app;

GRANT SELECT ON TABLE public.tenants TO identitybox_app;

GRANT SELECT ON TABLE public.users TO identitybox_app;

GRANT INSERT(tenant_id) ON TABLE public.users TO identitybox_app;

GRANT INSERT(email),UPDATE(email) ON TABLE public.users TO identitybox_app;

GRANT UPDATE(enabled) ON TABLE public.users TO identitybox_app;

GRANT INSERT(identity_id),UPDATE(identity_id) ON TABLE public.users TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workgroup_members TO identitybox_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workgroups TO identitybox_app;

INSERT INTO public.history_types (name, references_map) VALUES ('access_approvals', '{"item_id": "access_request_items", "approver_identity_id": "identities"}');
INSERT INTO public.history_types (name, references_map) VALUES ('access_notifications', '{"item_id": "access_request_items", "identity_id": "identities", "certification_item_id": "certification_items"}');
INSERT INTO public.history_types (name, references_map) VALUES ('access_request_items', '{"request_id": "access_requests", "identity_id": "identities", "workflow_id": "access_workflows", "target_role_id": "roles", "target_authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('access_request_policies', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('access_requests', '{"requester_identity_id": "identities"}');
INSERT INTO public.history_types (name, references_map) VALUES ('access_workflow_bindings', '{"workflow_id": "access_workflows", "target_role_id": "roles", "target_authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('access_workflows', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('account_authorizations', '{"account_id": "accounts", "authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('accounts', '{"identity_id": "identities", "application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('aggregation_runs', '{"application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('aggregation_tasks', '{"run_id": "aggregation_runs", "application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('application_secrets', '{"application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('applications', '{"owner_identity_id": "identities", "owner_workgroup_id": "workgroups"}');
INSERT INTO public.history_types (name, references_map) VALUES ('authorization_assignments', '{"identity_id": "identities", "authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('authorizations', '{"application_id": "applications", "owner_identity_id": "identities", "owner_workgroup_id": "workgroups"}');
INSERT INTO public.history_types (name, references_map) VALUES ('certification_campaigns', '{"closed_by": "users", "created_by": "users", "application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('certification_items', '{"decided_by": "users", "campaign_id": "certification_campaigns", "identity_id": "identities", "target_role_id": "roles", "decision_reviewer_id": "identities", "reviewer_identity_id": "identities", "target_authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('duty_policies', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('duty_policy_targets', '{"role_id": "roles", "policy_id": "duty_policies", "authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('duty_scans', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('duty_violations', '{"scan_id": "duty_scans", "policy_id": "duty_policies", "identity_id": "identities"}');
INSERT INTO public.history_types (name, references_map) VALUES ('external_identities', '{"user_id": "users", "provider_id": "identity_providers"}');
INSERT INTO public.history_types (name, references_map) VALUES ('identities', '{"manager_id": "identities", "owner_identity_id": "identities", "owner_workgroup_id": "workgroups"}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_attribute_definitions', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_attribute_mappings', '{"application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_attribute_refresh_plans', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_ownership_tasks', '{"identity_id": "identities", "previous_owner_id": "identities"}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_providers', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_refresh_tasks', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('identity_types', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('impersonation_sessions', '{"user_id": "users", "impersonator_user_id": "users"}');
INSERT INTO public.history_types (name, references_map) VALUES ('object_tag_assignments', '{"tag_id": "object_tags", "object_id": "tagged_objects"}');
INSERT INTO public.history_types (name, references_map) VALUES ('object_tags', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('platform_memberships', '{"user_id": "users", "permission_id": "platform_permissions"}');
INSERT INTO public.history_types (name, references_map) VALUES ('platform_permissions', '{"id": "authorizations", "tag_id": "object_tags", "object_id": "tagged_objects"}');
INSERT INTO public.history_types (name, references_map) VALUES ('platform_workgroup_entitlements', '{"workgroup_id": "workgroups", "authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('provisioning_memberships', '{"account_id": "accounts", "authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('provisioning_operations', '{"account_id": "accounts", "identity_id": "identities", "application_id": "applications", "request_item_id": "access_request_items", "owner_identity_id": "identities", "owner_workgroup_id": "workgroups", "certification_item_id": "certification_items"}');
INSERT INTO public.history_types (name, references_map) VALUES ('role_assignments', '{"role_id": "roles", "identity_id": "identities"}');
INSERT INTO public.history_types (name, references_map) VALUES ('role_authorizations', '{"role_id": "roles", "authorization_id": "authorizations"}');
INSERT INTO public.history_types (name, references_map) VALUES ('role_inclusions', '{"role_id": "roles", "included_role_id": "roles"}');
INSERT INTO public.history_types (name, references_map) VALUES ('saved_reports', '{"owner_id": "users"}');
INSERT INTO public.history_types (name, references_map) VALUES ('roles', '{"owner_identity_id": "identities", "owner_workgroup_id": "workgroups"}');
INSERT INTO public.history_types (name, references_map) VALUES ('scheduled_tasks', '{"application_id": "applications"}');
INSERT INTO public.history_types (name, references_map) VALUES ('scim_operations', '{"actor_id": "users"}');
INSERT INTO public.history_types (name, references_map) VALUES ('tenants', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('users', '{"identity_id": "identities"}');
INSERT INTO public.history_types (name, references_map) VALUES ('workgroup_members', '{"identity_id": "identities", "workgroup_id": "workgroups"}');
INSERT INTO public.history_types (name, references_map) VALUES ('workgroups', '{}');
INSERT INTO public.history_types (name, references_map) VALUES ('oauth_clients', '{"user_id": "users"}');

ALTER TABLE public.access_request_items ADD UNIQUE(tenant_id,id,identity_id,target_role_id);
ALTER TABLE public.role_assignments ADD UNIQUE(tenant_id,id,identity_id,role_id);
CREATE TABLE public.request_item_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  item_id uuid NOT NULL,
  identity_id uuid NOT NULL,
  target_role_id uuid NOT NULL,
  assignment_id uuid NOT NULL,
  UNIQUE(tenant_id,item_id,assignment_id),
  FOREIGN KEY(tenant_id,item_id,identity_id,target_role_id) REFERENCES public.access_request_items(tenant_id,id,identity_id,target_role_id) ON DELETE RESTRICT,
  FOREIGN KEY(tenant_id,assignment_id,identity_id,target_role_id) REFERENCES public.role_assignments(tenant_id,id,identity_id,role_id) ON DELETE RESTRICT
);
ALTER TABLE public.request_item_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_item_role_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.request_item_role_assignments USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT ON public.request_item_role_assignments TO identitybox_app;
CREATE TRIGGER request_item_role_assignments_audit AFTER INSERT ON public.request_item_role_assignments FOR EACH ROW EXECUTE FUNCTION public.capture_change();
INSERT INTO public.history_types(name,references_map) VALUES ('request_item_role_assignments','{"item_id":"access_request_items","assignment_id":"role_assignments","identity_id":"identities"}');

ALTER TABLE public.access_request_items ADD UNIQUE(tenant_id,id,identity_id,target_authorization_id);
ALTER TABLE public.authorization_assignments ADD UNIQUE(tenant_id,id,identity_id,authorization_id);
CREATE TABLE public.request_item_authorization_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  item_id uuid NOT NULL,
  identity_id uuid NOT NULL,
  target_authorization_id uuid NOT NULL,
  assignment_id uuid NOT NULL,
  UNIQUE(tenant_id,item_id,assignment_id),
  FOREIGN KEY(tenant_id,item_id,identity_id,target_authorization_id) REFERENCES public.access_request_items(tenant_id,id,identity_id,target_authorization_id) ON DELETE RESTRICT,
  FOREIGN KEY(tenant_id,assignment_id,identity_id,target_authorization_id) REFERENCES public.authorization_assignments(tenant_id,id,identity_id,authorization_id) ON DELETE RESTRICT
);
ALTER TABLE public.request_item_authorization_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_item_authorization_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.request_item_authorization_assignments USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT ON public.request_item_authorization_assignments TO identitybox_app;
CREATE TRIGGER request_item_authorization_assignments_audit AFTER INSERT ON public.request_item_authorization_assignments FOR EACH ROW EXECUTE FUNCTION public.capture_change();
INSERT INTO public.history_types(name,references_map) VALUES ('request_item_authorization_assignments','{"item_id":"access_request_items","assignment_id":"authorization_assignments","identity_id":"identities"}');

CREATE FUNCTION public.lock_governance_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Governance edits require READ COMMITTED isolation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('governance:'||coalesce(NEW.tenant_id,OLD.tenant_id)::text,0));
  RETURN coalesce(NEW,OLD);
END; $$;
CREATE TRIGGER a_governance_lock BEFORE INSERT OR UPDATE OR DELETE ON public.role_assignments FOR EACH ROW EXECUTE FUNCTION public.lock_governance_write();
CREATE TRIGGER a_governance_lock BEFORE INSERT OR UPDATE OR DELETE ON public.authorization_assignments FOR EACH ROW EXECUTE FUNCTION public.lock_governance_write();
CREATE TRIGGER a_governance_lock BEFORE INSERT OR UPDATE OR DELETE ON public.role_inclusions FOR EACH ROW EXECUTE FUNCTION public.lock_governance_write();
CREATE TRIGGER a_governance_lock BEFORE INSERT OR UPDATE OR DELETE ON public.role_authorizations FOR EACH ROW EXECUTE FUNCTION public.lock_governance_write();
CREATE TRIGGER a_governance_lock BEFORE INSERT OR UPDATE OR DELETE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.lock_governance_write();
CREATE TRIGGER a_governance_lock BEFORE INSERT OR UPDATE OR DELETE ON public.authorizations FOR EACH ROW EXECUTE FUNCTION public.lock_governance_write();
ALTER TABLE public.roles ADD CONSTRAINT roles_canonical_rule CHECK (assignment_rule IS NULL OR coalesce(assignment_rule->>'type' IN ('filter','javascript'),false));

CREATE TABLE public.aggregation_stage (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant_id uuid NOT NULL,
 run_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('accounts','authorizations','memberships')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 FOREIGN KEY(tenant_id,run_id) REFERENCES public.aggregation_runs(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX aggregation_stage_page ON public.aggregation_stage(tenant_id,run_id,kind,sequence);
CREATE UNIQUE INDEX aggregation_stage_account ON public.aggregation_stage(tenant_id,run_id,(coalesce(payload->>'accountType','user')),(payload->>'externalId')) WHERE kind='accounts';
CREATE UNIQUE INDEX aggregation_stage_authorization ON public.aggregation_stage(tenant_id,run_id,(payload->>'kind'),(payload->>'externalId')) WHERE kind='authorizations';
CREATE UNIQUE INDEX aggregation_stage_membership ON public.aggregation_stage(tenant_id,run_id,(coalesce(payload->>'accountType','user')),(payload->>'account'),(coalesce(payload->>'entitlementType','group')),(payload->>'authorization')) WHERE kind='memberships';
ALTER TABLE public.aggregation_stage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aggregation_stage FORCE ROW LEVEL SECURITY;
CREATE POLICY aggregation_stage_tenant ON public.aggregation_stage USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,DELETE ON public.aggregation_stage TO identitybox_app;
GRANT USAGE ON SEQUENCE public.aggregation_stage_sequence_seq TO identitybox_app;
`;
