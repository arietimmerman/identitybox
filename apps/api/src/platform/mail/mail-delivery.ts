import { renderEmailHtml } from './email-template';
import { assertExternalExecution, tenantRuntime } from '../database/tenant-runtime';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  url?: string;
  actionLabel?: string;
}

type MailConfiguration =
  | { provider: 'disabled' }
  | {
      provider: 'scaleway';
      project: string;
      token: string;
      region: string;
      from: string;
      name: string;
    };

// The endpoint is fixed: credentials in a deployment DSN must never select an arbitrary host.
export function mailConfiguration(env: NodeJS.ProcessEnv = process.env): MailConfiguration {
  const provider = env.MAIL_MAILER || 'disabled';
  if (provider === 'disabled') return { provider };
  if (provider !== 'scaleway') throw new Error('Unsupported MAIL_MAILER');
  let project = env.SCALEWAY_PROJECT_ID || '';
  let token = env.SCALEWAY_TOKEN || '';
  let region = env.SCALEWAY_REGION || 'fr-par';
  const value = env.MAILER_DSN || env.SCALEWAY_DSN;
  if (value) {
    try {
      const dsn = new URL(value);
      if (
        dsn.protocol !== 'scaleway+api:' ||
        dsn.hostname !== 'default' ||
        dsn.port ||
        (dsn.pathname && dsn.pathname !== '/') ||
        dsn.hash
      )
        throw new Error();
      project = decodeURIComponent(dsn.username);
      token = decodeURIComponent(dsn.password);
      region = dsn.searchParams.get('region') || 'fr-par';
    } catch {
      throw new Error('Invalid Scaleway mail DSN');
    }
  }
  if (
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(project) ||
    !token ||
    /[\r\n]/.test(token) ||
    region !== 'fr-par'
  )
    throw new Error('Scaleway mail credentials or region are not configured correctly');
  const from = env.MAIL_FROM_ADDRESS || '';
  const name = env.MAIL_FROM_NAME || 'Identitybox';
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(from) || /[\r\n]/.test(name))
    throw new Error('Scaleway mail sender is not configured correctly');
  return { provider, project, token, region, from, name };
}

@Injectable()
export class MailDelivery {
  onModuleInit(): void {
    mailConfiguration();
  }

  isConfigured(): boolean {
    return mailConfiguration().provider !== 'disabled';
  }

  async send(message: EmailMessage): Promise<void> {
    const runtime = tenantRuntime.getStore();
    if (runtime) assertExternalExecution(runtime.tenantId);
    try {
      const config = mailConfiguration();
      if (config.provider === 'disabled') throw new Error();
      const response = await fetch(
        `https://api.scaleway.com/transactional-email/v1alpha1/regions/${config.region}/emails`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Auth-Token': config.token },
          body: JSON.stringify({
            project_id: config.project,
            from: { email: config.from, name: config.name },
            to: [{ email: message.to }],
            subject:
              [...message.subject].length < 10
                ? `Identitybox: ${message.subject}`
                : message.subject,
            html: renderEmailHtml(message),
            text: [...message.text].length < 10 ? `${message.text}\n\nIdentitybox` : message.text,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }
      const result = (await response.json()) as { emails?: { id?: string; status?: string }[] };
      if (
        !Array.isArray(result.emails) ||
        !result.emails.length ||
        result.emails.some(
          (email) => !email.id || ['failed', 'canceled'].includes(email.status || ''),
        )
      )
        throw new Error();
    } catch {
      // Provider responses and DSNs can contain credentials, recipients and login tokens.
      throw new ServiceUnavailableException('Unable to send email');
    }
  }
}
