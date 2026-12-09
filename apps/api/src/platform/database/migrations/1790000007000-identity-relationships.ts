import { MigrationInterface, QueryRunner } from 'typeorm';

export class IdentityRelationships1790000007000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      SELECT set_config('app.actor','system:migration:identity-relationships',true);
      UPDATE identity_types SET require_owner=false WHERE category='person' AND require_owner;
      UPDATE identities i SET owner_identity_id=NULL,owner_workgroup_id=NULL
        FROM identity_types t WHERE t.tenant_id=i.tenant_id AND t.key=i.kind AND t.category='person'
        AND (i.owner_identity_id IS NOT NULL OR i.owner_workgroup_id IS NOT NULL);
      UPDATE identities i SET manager_id=NULL FROM identity_types t
        WHERE t.tenant_id=i.tenant_id AND t.key=i.kind AND i.manager_id IS NOT NULL AND
        (t.category<>'person' OR NOT EXISTS(SELECT 1 FROM identities m JOIN identity_types mt
          ON mt.tenant_id=m.tenant_id AND mt.key=m.kind WHERE m.tenant_id=i.tenant_id AND m.id=i.manager_id AND mt.category='person'));
      UPDATE identity_ownership_tasks task SET status='resolved',resolved_at=now()
        FROM identities i JOIN identity_types t ON t.tenant_id=i.tenant_id AND t.key=i.kind
        WHERE task.tenant_id=i.tenant_id AND task.identity_id=i.id AND t.category='person' AND task.status='pending';
      UPDATE applications a SET authoritative_source=a.authoritative_source-'ownerIdentityId'-'ownerWorkgroupId'
        WHERE EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=a.tenant_id AND t.key=a.authoritative_source->>'identityType' AND t.category='person')
        AND (a.authoritative_source ? 'ownerIdentityId' OR a.authoritative_source ? 'ownerWorkgroupId');
      UPDATE applications a SET connector_config=jsonb_set(a.connector_config,'{objectTypes,accounts}',(
        SELECT jsonb_agg(CASE WHEN EXISTS(SELECT 1 FROM identity_types t WHERE t.tenant_id=a.tenant_id AND t.key=item->'identitySource'->>'identityType' AND t.category='person')
          THEN jsonb_set(item,'{identitySource}',(item->'identitySource')-'ownerIdentityId'-'ownerWorkgroupId') ELSE item END ORDER BY ordinal)
        FROM jsonb_array_elements(a.connector_config->'objectTypes'->'accounts') WITH ORDINALITY AS x(item,ordinal)))
        WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(a.connector_config->'objectTypes'->'accounts') x
          JOIN identity_types t ON t.tenant_id=a.tenant_id AND t.key=x->'identitySource'->>'identityType' AND t.category='person'
          WHERE x->'identitySource' ? 'ownerIdentityId' OR x->'identitySource' ? 'ownerWorkgroupId');

      CREATE FUNCTION public.validate_identity_relationships() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE category text; required boolean; target_category text;
      BEGIN
        IF TG_OP='UPDATE' AND NEW.kind IS NOT DISTINCT FROM OLD.kind AND NEW.manager_id IS NOT DISTINCT FROM OLD.manager_id
          AND NEW.owner_identity_id IS NOT DISTINCT FROM OLD.owner_identity_id AND NEW.owner_workgroup_id IS NOT DISTINCT FROM OLD.owner_workgroup_id THEN RETURN NEW; END IF;
        SELECT t.category,t.require_owner INTO category,required FROM identity_types t
          WHERE t.tenant_id=NEW.tenant_id AND t.key=NEW.kind FOR SHARE;
        IF category='person' AND (NEW.owner_identity_id IS NOT NULL OR NEW.owner_workgroup_id IS NOT NULL) THEN
          RAISE EXCEPTION 'Human identities have a manager, not an owner' USING ERRCODE='23514';
        END IF;
        IF category<>'person' AND NEW.manager_id IS NOT NULL THEN
          RAISE EXCEPTION 'Non-human identities have an owner, not a manager' USING ERRCODE='23514';
        END IF;
        IF required AND NEW.owner_identity_id IS NULL AND NEW.owner_workgroup_id IS NULL THEN
          RAISE EXCEPTION 'This identity type requires an accountable owner' USING ERRCODE='23514';
        END IF;
        IF NEW.manager_id IS NOT NULL THEN
          SELECT t.category INTO target_category FROM identities i JOIN identity_types t ON t.tenant_id=i.tenant_id AND t.key=i.kind
            WHERE i.tenant_id=NEW.tenant_id AND i.id=NEW.manager_id FOR SHARE OF i,t;
          IF target_category IS DISTINCT FROM 'person' THEN RAISE EXCEPTION 'Manager must be a human identity in this tenant' USING ERRCODE='23514'; END IF;
        END IF;
        IF NEW.owner_identity_id IS NOT NULL THEN
          SELECT t.category INTO target_category FROM identities i JOIN identity_types t ON t.tenant_id=i.tenant_id AND t.key=i.kind
            WHERE i.tenant_id=NEW.tenant_id AND i.id=NEW.owner_identity_id FOR SHARE OF i,t;
          IF target_category IS DISTINCT FROM 'person' THEN RAISE EXCEPTION 'Owner must be a human identity in this tenant' USING ERRCODE='23514'; END IF;
        END IF;
        IF TG_OP='UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind AND category<>'person' AND EXISTS(
          SELECT 1 FROM identities i WHERE i.tenant_id=NEW.tenant_id AND (i.manager_id=NEW.id OR i.owner_identity_id=NEW.id)) THEN
          RAISE EXCEPTION 'Reassign dependent managers and owners before changing identity category' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
      CREATE CONSTRAINT TRIGGER identities_validate_relationships AFTER INSERT OR UPDATE
        ON identities DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION public.validate_identity_relationships();
      CREATE FUNCTION public.validate_identity_type_relationships() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.category='person' AND NEW.require_owner THEN RAISE EXCEPTION 'Human identity types cannot require an owner' USING ERRCODE='23514'; END IF;
        IF TG_OP='UPDATE' AND NEW.category IS DISTINCT FROM OLD.category AND EXISTS(
          SELECT 1 FROM identities i WHERE i.tenant_id=NEW.tenant_id AND i.kind=NEW.key AND
            ((NEW.category='person' AND (i.owner_identity_id IS NOT NULL OR i.owner_workgroup_id IS NOT NULL)) OR
             (NEW.category<>'person' AND (i.manager_id IS NOT NULL OR EXISTS(SELECT 1 FROM identities d WHERE d.tenant_id=i.tenant_id AND (d.manager_id=i.id OR d.owner_identity_id=i.id)))))) THEN
          RAISE EXCEPTION 'Reassign incompatible relationships before changing identity category' USING ERRCODE='23514';
        END IF;
        IF NEW.require_owner AND EXISTS(SELECT 1 FROM identities i WHERE i.tenant_id=NEW.tenant_id AND i.kind=NEW.key AND i.owner_identity_id IS NULL AND i.owner_workgroup_id IS NULL) THEN
          RAISE EXCEPTION 'Assign owners before requiring ownership' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$;
      CREATE CONSTRAINT TRIGGER identity_types_validate_relationships AFTER INSERT OR UPDATE ON identity_types
        DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION public.validate_identity_type_relationships();
    `);
  }
  async down(): Promise<void> {
    throw new Error('Forward-only migration; removed relationships remain in audit history');
  }
}
