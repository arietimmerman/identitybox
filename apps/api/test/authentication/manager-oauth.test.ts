import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManagerController } from '../../src/modules/authentication/manager.controller';
import { hashToken } from '../../src/modules/authentication/auth.context';
import { DataSource } from 'typeorm';
import { Request } from 'express';

test('manager OAuth uses browser-bound single-use flows and accepts verified provider email only', async () => {
  const previousFetch = global.fetch;
  const saved = { ...process.env };
  const flows = new Map<string, any>();
  const emails: string[] = [];
  const source = {
    query: async (sql: string, args: any[]) => {
      if (sql.startsWith('INSERT INTO manager_oauth'))
        flows.set(args[0], { browser: args[1], provider: args[2], verifier: args[3] });
      if (sql.startsWith('WITH consumed')) {
        const row = flows.get(args[0]);
        if (!row || row.browser !== args[1] || row.provider !== args[2]) return [];
        flows.delete(args[0]);
        return [row];
      }
      return [];
    },
    transaction: async (work: any) =>
      work({
        query: async (sql: string, args: any[]) => {
          if (sql.startsWith('INSERT INTO tenant_managers')) emails.push(args[0]);
          return [];
        },
      }),
  } as unknown as DataSource;
  const controller = new ManagerController(source, {} as any, {} as any, {} as any, {} as any);
  const request = { ip: 'test' } as Request;
  let verified = false;
  global.fetch = async (input, init) => {
    const url = String(input);
    assert.equal(init?.redirect, 'error');
    if (url.includes('/token') || url.includes('/access_token')) {
      assert.ok(String(init?.body).includes('code_verifier='));
      return Response.json({ access_token: 'provider-secret' });
    }
    if (url.includes('/user/emails'))
      return Response.json([{ email: 'Owner@Example.test', primary: true, verified }]);
    return Response.json({ email: 'Owner@Example.test', email_verified: verified });
  };
  try {
    process.env.APP_ORIGIN = 'https://app.example.test';
    for (const provider of ['github', 'google']) {
      process.env[`MANAGER_${provider.toUpperCase()}_CLIENT_ID`] = 'client';
      process.env[`MANAGER_${provider.toUpperCase()}_CLIENT_SECRET`] = 'secret';
      const flow = await controller.start(provider, request);
      const url = new URL(flow.authorizationUrl);
      assert.equal(
        url.searchParams.get('redirect_uri'),
        `https://app.example.test/manager/${provider}/callback`,
      );
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(flows.has(hashToken(flow.state)), true);
      await assert.rejects(
        controller.complete(provider, request, {
          state: flow.state,
          browserSecret: 'wrong',
          code: 'code',
        }),
        /expired/,
      );
      await assert.rejects(
        controller.complete(provider, request, { ...flow, code: 'code' }),
        /verified email/,
      );
      await assert.rejects(
        controller.complete(provider, request, { ...flow, code: 'code' }),
        /expired/,
      );
      verified = true;
      const good = await controller.start(provider, request);
      const result = await controller.complete(provider, request, { ...good, code: 'code' });
      assert.match(result.token, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(emails.at(-1), 'owner@example.test');
      verified = false;
    }
    assert.equal(emails.length, 2);
    await assert.rejects(controller.start('other', request), /Unknown provider/);
  } finally {
    global.fetch = previousFetch;
    process.env = saved;
  }
});
