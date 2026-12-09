import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MailDelivery, mailConfiguration } from '../../src/platform/mail/mail-delivery';

const project = 'd7b67792-c4c2-4eba-b4b0-9d9423fabcff';
const settings = {
  MAIL_MAILER: 'scaleway',
  SCALEWAY_DSN: `scaleway+api://${project}:test-token@default?region=fr-par`,
  MAIL_FROM_ADDRESS: 'support@example.com',
  MAIL_FROM_NAME: 'Identitybox',
};
async function environment(values: NodeJS.ProcessEnv, work: () => Promise<void>) {
  const keys = [
    'MAIL_MAILER',
    'MAILER_DSN',
    'SCALEWAY_DSN',
    'SCALEWAY_PROJECT_ID',
    'SCALEWAY_TOKEN',
    'SCALEWAY_REGION',
    'MAIL_FROM_ADDRESS',
    'MAIL_FROM_NAME',
    'NODE_ENV',
    'APP_ORIGIN',
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  try {
    await work();
  } finally {
    for (const key of keys)
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
  }
}

test('Scaleway uses the documented API payload with credentials only in the auth header', async (t) => {
  await environment(settings, async () => {
    const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(
        url,
        'https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails',
      );
      assert.equal((init.headers as Record<string, string>)['X-Auth-Token'], 'test-token');
      const { html, ...payload } = JSON.parse(init.body as string);
      assert.match(html, /<!doctype html>/);
      assert.match(html, /href="https:\/\/example.com\/#token=test"/);
      assert.deepEqual(payload, {
        project_id: project,
        from: { email: 'support@example.com', name: 'Identitybox' },
        to: [{ email: 'person@example.com' }],
        subject: 'Log in to Identitybox',
        text: 'Login link: https://example.com/#token=test',
      });
      assert.ok(init.signal);
      return new Response(JSON.stringify({ emails: [{ id: 'email-id', status: 'new' }] }));
    });
    const mail = new MailDelivery();
    assert.equal(mail.isConfigured(), true);
    await mail.send({
      to: 'person@example.com',
      subject: 'Log in to Identitybox',
      text: 'Login link: https://example.com/#token=test',
      url: 'https://example.com/#token=test',
    });
    assert.equal(fetch.mock.callCount(), 1);
  });
});

test('Scaleway errors, invalid acknowledgements and timeouts stay generic for durable retries', async (t) => {
  await environment(settings, async () => {
    const fetch = t.mock.method(globalThis, 'fetch');
    for (const response of [
      new Response('token=private recipient=secret', { status: 403 }),
      new Response('{"emails":[]}'),
      new Response('{"emails":[{"id":"x","status":"failed"}]}'),
    ]) {
      fetch.mock.mockImplementation(async () => response);
      await assert.rejects(
        new MailDelivery().send({
          to: 'person@example.com',
          subject: 'Access notification',
          text: 'test',
        }),
        (error) => error instanceof Error && error.message === 'Unable to send email',
      );
    }
    fetch.mock.mockImplementation(async () => {
      throw new Error('secret DSN');
    });
    await assert.rejects(
      new MailDelivery().send({
        to: 'person@example.com',
        subject: 'Access notification',
        text: 'test',
      }),
      /Unable to send email/,
    );
  });
});

test('retired mail providers are rejected', () => {
  assert.throws(() => mailConfiguration({ MAIL_MAILER: 'webhook' }), /Unsupported MAIL_MAILER/);
});

test('DSNs cannot redirect secrets and malformed configuration never reveals the credential', () => {
  for (const SCALEWAY_DSN of [
    'secret',
    `https://${project}:secret@default`,
    `scaleway+api://${project}:secret@attacker.example`,
    `scaleway+api://${project}:secret@default?region=attacker`,
  ]) {
    assert.throws(
      () => mailConfiguration({ ...settings, SCALEWAY_DSN }),
      (error) => error instanceof Error && !error.message.includes('secret'),
    );
  }
  assert.equal(mailConfiguration({}).provider, 'disabled');
  assert.equal(
    mailConfiguration({
      ...settings,
      SCALEWAY_DSN: undefined,
      SCALEWAY_PROJECT_ID: project,
      SCALEWAY_TOKEN: 'test-token',
    }).provider,
    'scaleway',
  );
  assert.throws(
    () => mailConfiguration({ ...settings, MAIL_FROM_ADDRESS: 'bad\r\nsender' }),
    /sender/,
  );
});

test('production login links use Scaleway without a webhook', async (t) => {
  const { AuthController } = await import('../../src/modules/authentication/auth.controller');
  await environment(
    { ...settings, NODE_ENV: 'production', APP_ORIGIN: 'https://identitybox.example' },
    async () => {
      const previousNode = process.env.NODE_ENV;
      const previousOrigin = process.env.APP_ORIGIN;
      try {
        t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
          const body = JSON.parse(init.body as string);
          assert.equal(body.to[0].email, 'person@example.com');
          assert.match(body.text, /https:\/\/identitybox.example\/tenant\/login#token=login-token/);
          return new Response('{"emails":[{"id":"message-id","status":"new"}]}');
        });
        const manager = { query: async () => [{ id: 'user' }] };
        const controller = new AuthController(
          { issue: async () => 'login-token' } as never,
          {
            run: async (_tenant: string, _actor: string, work: (m: unknown) => Promise<unknown>) =>
              work(manager),
          } as never,
          {} as never,
          new MailDelivery(),
        );
        const response = await controller.magic('tenant', { email: 'person@example.com' }, {
          ip: '127.0.0.1',
        } as never);
        assert.match(response.message, /login link has been sent/);
      } finally {
        if (previousNode === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNode;
        if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
        else process.env.APP_ORIGIN = previousOrigin;
      }
    },
  );
});

test('access notifications use shared mail delivery and preserve retry status on failure', async () => {
  const { AccessEmailWorker } = await import(
    '../../src/modules/access-requests/access-requests.worker'
  );
  for (const fails of [false, true]) {
    const updates: unknown[][] = [];
    let sent = 0;
    const manager = {
      query: async (sql: string, parameters: unknown[]) => {
        if (sql.includes('SELECT n.id'))
          return [
            {
              id: 'notice',
              email: 'person@example.com',
              subject: 'Access notification',
              message: 'Approved access',
            },
          ];
        updates.push(parameters);
        return [];
      },
    };
    const mail = {
      isConfigured: () => true,
      send: async () => {
        sent++;
        if (fails) throw new Error('unavailable');
      },
    };
    const context = {
      run: async (_tenant: string, _actor: unknown, work: (m: unknown) => Promise<unknown>) =>
        work(manager),
    };
    const worker = new AccessEmailWorker({} as never, context as never, mail as never);
    await worker.processEmailOutbox('tenant');
    assert.equal(sent, 1);
    assert.ok(updates.some((parameters) => parameters[1] === (fails ? 'pending' : 'sent')));
  }
});

test('short notification content retains its meaning and meets Scaleway minimum lengths', async (t) => {
  await environment(settings, async () => {
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      assert.equal(body.subject, 'Identitybox: SAP');
      assert.equal(body.text, 'Approved\n\nIdentitybox');
      return new Response('{"emails":[{"id":"message-id","status":"new"}]}');
    });
    await new MailDelivery().send({ to: 'person@example.com', subject: 'SAP', text: 'Approved' });
  });
});

test('HTML escapes notification content and rejects unsafe action URLs', async () => {
  const { renderEmailHtml } = await import('../../src/platform/mail/email-template');
  const message = {
    to: 'person@example.com',
    subject: '<script>title</script>',
    text: '<img src=x onerror=alert(1)> & text\nNext line',
  };
  const html = renderEmailHtml(message);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
  assert.match(html, /&amp; text<br>Next line/);
  assert.match(
    renderEmailHtml({ ...message, url: 'https://example.com/?a=1&b=2', actionLabel: '<Login>' }),
    /a=1&amp;b=2/,
  );
  assert.throws(() => renderEmailHtml({ ...message, url: 'javascript:alert(1)' }));
});
