import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProvisioningInheritedEvidence1790000015000 implements MigrationInterface {
  async up(_q: QueryRunner): Promise<void> {
    // TenantLifecycle1790000002000 already installs this function, column and trigger.
    // Retain the migration marker without trying to recreate the same objects.
  }

  async down(): Promise<void> {
    throw new Error('Forward-only migration');
  }
}
