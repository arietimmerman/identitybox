import { MigrationInterface, QueryRunner } from 'typeorm';

/** Keep per-object evidence, but amortize history writes across each inventory statement. */
export class BatchedInventoryHistory1790000001000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
CREATE FUNCTION public.capture_inventory_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE rows_sql text; refs jsonb;
BEGIN
  SELECT references_map INTO refs FROM public.history_types WHERE name=TG_TABLE_NAME;
  IF NOT FOUND THEN RAISE EXCEPTION 'History policy missing for %',TG_TABLE_NAME; END IF;
  IF TG_OP='INSERT' THEN
    rows_sql := 'SELECT NULL::jsonb old_data,to_jsonb(n) new_data FROM audit_new n';
  ELSIF TG_OP='DELETE' THEN
    rows_sql := 'SELECT to_jsonb(o) old_data,NULL::jsonb new_data FROM audit_old o';
  ELSE
    rows_sql := 'SELECT to_jsonb(o) old_data,to_jsonb(n) new_data FROM audit_old o JOIN audit_new n USING(tenant_id,id)
      WHERE (to_jsonb(o)-''version''-''updated_at''-''last_observed_at''-''observed_at'') IS DISTINCT FROM
        (to_jsonb(n)-''version''-''updated_at''-''last_observed_at''-''observed_at'')';
  END IF;
  EXECUTE format($query$
    WITH changes AS MATERIALIZED (
      SELECT (coalesce(new_data,old_data)->>'tenant_id')::uuid tenant_id,
        (coalesce(new_data,old_data)->>'id')::uuid entity_id,old_data,new_data
      FROM (%s) source
    ), change_sets AS (
      INSERT INTO public.history_change_sets(tenant_id,transaction_id,actor,impersonator_user_id,request_id)
      SELECT DISTINCT tenant_id,txid_current(),
        coalesce(nullif(current_setting('app.actor',true),''),session_user),
        nullif(current_setting('app.impersonator_id',true),'')::uuid,
        nullif(current_setting('app.request_id',true),'') FROM changes
      ON CONFLICT DO NOTHING
    ), events AS (
      INSERT INTO public.object_history(tenant_id,entity_type,entity_id,operation,snapshot,previous_sequence,transaction_id,schema_version)
      SELECT c.tenant_id,$1,c.entity_id,$2,c.new_data,h.latest_sequence,txid_current(),1
      FROM changes c LEFT JOIN public.history_objects h
        ON h.tenant_id=c.tenant_id AND h.entity_type=$1 AND h.entity_id=c.entity_id
      RETURNING tenant_id,entity_id,sequence
    ), objects AS (
      INSERT INTO public.history_objects(tenant_id,entity_type,entity_id,label,deleted,latest_sequence)
      SELECT e.tenant_id,$1,e.entity_id,
        coalesce((coalesce(c.new_data,c.old_data))->>'display_name',
          (coalesce(c.new_data,c.old_data))->>'name', (coalesce(c.new_data,c.old_data))->>'username',
          (coalesce(c.new_data,c.old_data))->>'key', (coalesce(c.new_data,c.old_data))->>'email',e.entity_id::text),
        $2='DELETE',e.sequence FROM events e JOIN changes c USING(tenant_id,entity_id)
      ON CONFLICT(tenant_id,entity_type,entity_id) DO UPDATE SET
        label=EXCLUDED.label,deleted=EXCLUDED.deleted,latest_sequence=EXCLUDED.latest_sequence
    ), subject_refs AS MATERIALIZED (
      SELECT DISTINCT e.tenant_id,r.value entity_type,s.id::uuid entity_id,e.sequence
      FROM events e JOIN changes c USING(tenant_id,entity_id)
      CROSS JOIN LATERAL jsonb_each_text($3) r
      CROSS JOIN LATERAL (VALUES(c.old_data->>r.key),(c.new_data->>r.key)) s(id)
      WHERE s.id IS NOT NULL
    )
    INSERT INTO public.history_subjects(tenant_id,entity_type,entity_id,sequence)
    SELECT tenant_id,$1,entity_id,sequence FROM events
    UNION SELECT tenant_id,entity_type,entity_id,sequence FROM subject_refs
    UNION SELECT r.tenant_id,'identities',a.identity_id,r.sequence FROM subject_refs r
      JOIN public.accounts a ON a.tenant_id=r.tenant_id AND a.id=r.entity_id
      WHERE r.entity_type='accounts' AND a.identity_id IS NOT NULL
    ON CONFLICT DO NOTHING
  $query$,rows_sql) USING TG_TABLE_NAME::text,TG_OP::text,refs;
  RETURN NULL;
END; $$;
`);
    for (const table of ['accounts', 'authorizations', 'account_authorizations']) {
      await q.query(`DROP TRIGGER ${table}_audit ON public.${table};
        CREATE TRIGGER ${table}_audit_insert AFTER INSERT ON public.${table}
          REFERENCING NEW TABLE AS audit_new FOR EACH STATEMENT EXECUTE FUNCTION public.capture_inventory_changes();
        CREATE TRIGGER ${table}_audit_update AFTER UPDATE ON public.${table}
          REFERENCING OLD TABLE AS audit_old NEW TABLE AS audit_new FOR EACH STATEMENT EXECUTE FUNCTION public.capture_inventory_changes();
        CREATE TRIGGER ${table}_audit_delete AFTER DELETE ON public.${table}
          REFERENCING OLD TABLE AS audit_old FOR EACH STATEMENT EXECUTE FUNCTION public.capture_inventory_changes();`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    for (const table of ['accounts', 'authorizations', 'account_authorizations']) {
      for (const operation of ['insert', 'update', 'delete'])
        await q.query(`DROP TRIGGER ${table}_audit_${operation} ON public.${table}`);
      await q.query(`CREATE TRIGGER ${table}_audit AFTER INSERT OR UPDATE OR DELETE ON public.${table}
        FOR EACH ROW EXECUTE FUNCTION public.capture_change()`);
    }
    await q.query('DROP FUNCTION public.capture_inventory_changes()');
  }
}
