import { MigrationInterface, QueryRunner } from 'typeorm';

export class PlatformBrand1790000017000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Retain the installed bootstrap function, including its privileges and tenant logic.
    await q.query(`
      DO $$
      BEGIN
        EXECUTE replace(
          pg_get_functiondef('public.initialize_platform_application(uuid,uuid)'::regprocedure),
          'IdentityBox', 'Identitybox'
        );
      END $$;
      UPDATE public.applications
      SET name = CASE
            WHEN name IN ('IdentityBox', 'IdentityBox platform (' || tenant_id || ')')
              THEN replace(name, 'IdentityBox', 'Identitybox')
            ELSE name END,
          description = CASE WHEN description = 'Govern login accounts and IdentityBox permissions'
            THEN 'Govern login accounts and Identitybox permissions' ELSE description END
      WHERE connector_type = 'platform'
        AND (name IN ('IdentityBox', 'IdentityBox platform (' || tenant_id || ')')
          OR description = 'Govern login accounts and IdentityBox permissions');
    `);
  }

  async down(): Promise<void> {
    throw new Error('Forward-only migration');
  }
}
