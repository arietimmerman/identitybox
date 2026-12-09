import { MigrationInterface, QueryRunner } from 'typeorm';

export class DefaultRemovalWorkflow1790000016000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`INSERT INTO public.access_workflows(tenant_id,name,steps,active)
      SELECT t.id,'Default access removal (no approvals)',
        '[{"type":"notification","recipients":[{"type":"requester"}],"title":"Access removal requested"}]'::jsonb,true
      FROM public.tenants t WHERE NOT EXISTS (
        SELECT 1 FROM public.access_workflows w WHERE w.tenant_id=t.id AND w.name='Default access removal (no approvals)'
      )`);
  }
  async down(): Promise<void> {
    throw new Error('Forward-only migration');
  }
}
