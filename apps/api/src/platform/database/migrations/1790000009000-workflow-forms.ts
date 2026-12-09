import { MigrationInterface, QueryRunner } from 'typeorm';
export class WorkflowForms1790000009000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE access_request_items
      ADD COLUMN form_responses jsonb NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN skipped_steps jsonb NOT NULL DEFAULT '[]'::jsonb`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE access_request_items DROP COLUMN form_responses, DROP COLUMN skipped_steps',
    );
  }
}
