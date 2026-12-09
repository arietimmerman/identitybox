import { DataSource } from 'typeorm';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Module, UnauthorizedException } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { OAuthController } from '../../src/modules/authentication/oauth.controller';
import { OAuthClients } from '../../src/modules/authentication/oauth.service';
import { AuthGuard } from '../../src/modules/authentication/auth.guard';
import { ApplicationValidationPipe } from '../../src/platform/security/oauth-validation.pipe';
import { AuthService } from '../../src/modules/authentication/auth.service';

test('OAuth transport supports form POST, Basic authentication, strict validation and human-only consent', async () => {
  const tenant = randomUUID(),
    client = randomUUID(),
    calls: any[] = [],
    consents: any[][] = [];
  const service = {
    token: async (t: string, body: any) => {
      calls.push({ t, body });
      if (body.client_secret === 'wrong') throw new UnauthorizedException('Invalid credentials');
      return { access_token: 'opaque', token_type: 'Bearer', expires_in: 3600 };
    },
    register: async () => ({ client_id: client }),
    authorize: async (...args: any[]) => {
      consents.push(args);
      return { redirectUri: 'https://client.example/callback?code=code' };
    },
  };
  @Module({
    controllers: [OAuthController],
    providers: [
      AuthGuard,
      { provide: DataSource, useValue: { query: async () => [] } },
      { provide: OAuthClients, useValue: service },
      {
        provide: AuthService,
        useValue: {
          validateSession: async (_t: string, authorization: string) => ({
            userId: randomUUID(),
            ...(authorization === 'Bearer oauth' ? { oauthClientId: client } : {}),
            ...(authorization === 'Bearer impersonating' ? { impersonatorId: randomUUID() } : {}),
          }),
        },
      },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create<NestExpressApplication>(TestModule, { logger: false });
  app.set('trust proxy', 'loopback');
  app.useGlobalPipes(
    new ApplicationValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: client,
      client_secret: 'secret',
      extension_parameter: 'ignored',
    });
    const response = await fetch(`${base}/auth/oauth/${tenant}/token`, {
      method: 'POST',
      body: form,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(calls[0].t, tenant);
    assert.equal(calls[0].body.client_secret, 'secret');
    assert.equal(calls[0].body.extension_parameter, undefined);
    const basic = await fetch(`${base}/auth/oauth/${tenant}/token`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(client + ':secret').toString('base64') },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
    assert.equal(basic.status, 200);
    assert.equal(calls[1].body.client_id, client);
    const bad = await fetch(`${base}/auth/oauth/${tenant}/token`, {
      method: 'POST',
      body: new URLSearchParams({ ...Object.fromEntries(form), client_secret: 'wrong' }),
    });
    assert.equal(bad.status, 401);
    assert.equal(((await bad.json()) as any).error, 'invalid_client');
    const unknown = await fetch(`${base}/auth/oauth/${tenant}/token`, {
      method: 'POST',
      body: new URLSearchParams({ ...Object.fromEntries(form), grant_type: 'password' }),
    });
    assert.equal(unknown.status, 400);
    const authorize = {
      client_id: client,
      response_type: 'code',
      redirect_uri: 'https://client.example/callback',
      state: 'state',
      prompt: 'consent',
      code_challenge_method: 'S256',
      code_challenge: 'x'.repeat(43),
    };
    for (const token of ['oauth', 'impersonating', 'human']) {
      const consent = await fetch(`${base}/auth/oauth/authorize`, {
        method: 'POST',
        headers: {
          'X-Tenant-Id': tenant,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(authorize),
      });
      assert.equal(consent.status, token === 'oauth' ? 403 : 201);
      if (token !== 'oauth') {
        assert.equal(
          consents.at(-1)?.[3],
          token === 'impersonating' ? 'Bearer impersonating' : undefined,
        );
      }
    }
    const register = (t: string, forwarded: string) =>
      fetch(`${base}/auth/oauth/${t}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwarded },
        body: JSON.stringify({
          redirect_uris: ['https://client.example/callback'],
          grant_types: ['authorization_code', 'refresh_token'],
          logo_uri: 'https://client.example/logo.png',
        }),
      });
    for (let i = 0; i < 10; i++) assert.equal((await register(tenant, '192.0.2.1')).status, 201);
    const limited = await register(tenant, '192.0.2.1');
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.ok(limited.headers.get('x-request-id'));
    assert.equal((await register(tenant, '192.0.2.2')).status, 201, 'separate client IP budget');
    assert.equal((await register(randomUUID(), '192.0.2.1')).status, 201, 'separate tenant budget');
    assert.equal(
      (await register(tenant, '198.51.100.1, 192.0.2.1')).status,
      429,
      'client-supplied X-Forwarded-For prefixes cannot evade the proxy boundary',
    );
    const independent = await fetch(`${base}/auth/oauth/${tenant}/token`, {
      method: 'POST',
      headers: { 'X-Forwarded-For': '192.0.2.1' },
      body: form,
    });
    assert.equal(independent.status, 200, 'registration does not consume token budget');
  } finally {
    await app.close();
  }
});
