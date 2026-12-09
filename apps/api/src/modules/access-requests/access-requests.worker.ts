import { MailDelivery } from '../../platform/mail/mail-delivery';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EntityManager } from 'typeorm';
import { TenantContext } from '../../platform/database/tenant-context';

@Injectable()
export class AccessEmailWorker {
  constructor(
    private readonly source: DataSource,
    private readonly context: TenantContext,
    private readonly mail: MailDelivery,
  ) {}
  async process() {
    const tenants = await this.source.query(
      'SELECT tenant_id AS id FROM due_access_notification_tenants()',
    );
    for (const tenant of tenants) await this.processEmailOutbox(tenant.id);
  }
  private run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async processEmailOutbox(tenant: string) {
    if (!this.mail.isConfigured()) {
      await this.run(tenant, 'system:access-email', (m) =>
        m.query(
          "UPDATE access_notifications SET email_status='failed' WHERE tenant_id=$1 AND email_status='pending'",
          [tenant],
        ),
      );
      return;
    }
    await this.run(tenant, 'system:access-email', async (m) => {
      const rows = await m.query(
        `SELECT n.id,n.tenant_id,n.subject,n.message,i.email FROM access_notifications n JOIN identities i ON i.tenant_id=n.tenant_id AND i.id=n.identity_id
        WHERE n.tenant_id=$1 AND n.email_status='pending' AND n.email_next_attempt_at<=now() AND n.email_attempts<8
        ORDER BY n.created_at LIMIT 10 FOR UPDATE OF n SKIP LOCKED`,
        [tenant],
      );
      for (const row of rows) {
        let success = false;
        try {
          await this.mail.send({ to: row.email, subject: row.subject, text: row.message });
          success = true;
        } catch {
          success = false;
        }
        await m.query(
          `UPDATE access_notifications SET email_status=$2,email_attempts=email_attempts+1,email_next_attempt_at=now()+LEAST(power(2,email_attempts+1),3600)*interval '1 second' WHERE tenant_id=$1 AND id=$3`,
          [tenant, success ? 'sent' : 'pending', row.id],
        );
      }
      await m.query(
        "UPDATE access_notifications SET email_status='failed' WHERE tenant_id=$1 AND email_status='pending' AND email_attempts>=8",
        [tenant],
      );
    });
  }
}
