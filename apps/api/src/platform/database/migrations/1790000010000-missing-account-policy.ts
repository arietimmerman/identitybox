import { MigrationInterface, QueryRunner } from 'typeorm';
export class MissingAccountPolicy1790000010000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE applications DROP CONSTRAINT applications_missing_account_action_check;
      ALTER TABLE applications ADD CONSTRAINT applications_missing_account_action_check CHECK (missing_account_action IN ('keep','disable','delete'));
      ALTER TABLE applications ALTER COLUMN missing_account_action SET DEFAULT 'delete';
      CREATE FUNCTION public.platform_missing_account_policy() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.connector_type='platform' THEN
          NEW.missing_account_action := 'keep';
          NEW.missing_account_threshold_percent := NULL;
        END IF;
        RETURN NEW;
      END; $$;
      CREATE TRIGGER applications_platform_missing_policy BEFORE INSERT OR UPDATE ON applications
        FOR EACH ROW EXECUTE FUNCTION public.platform_missing_account_policy();
      ALTER TABLE applications ADD COLUMN missing_account_threshold_percent integer CHECK (missing_account_threshold_percent BETWEEN 0 AND 100);
      ALTER TABLE provisioning_operations DROP CONSTRAINT provisioning_operations_tenant_id_application_id_account_i_fkey;
      ALTER TABLE provisioning_operations ADD CONSTRAINT provisioning_operations_tenant_id_application_id_account_i_fkey FOREIGN KEY (tenant_id, application_id, account_id) REFERENCES accounts(tenant_id, application_id, id) ON DELETE SET NULL (account_id);`);
  }
  async down(): Promise<void> {
    throw new Error('Forward-only migration');
  }
}
