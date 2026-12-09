import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { OAuthClients, validateRedirectUris } from '../../src/modules/authentication/oauth.service';
import { hashToken } from '../../src/modules/authentication/auth.context';
import { OAuthTokenBody } from '../../src/modules/authentication/oauth.dto';
import { TenantContext } from '../../src/platform/database/tenant-context';

function fakeClient(overrides: Record<string, unknown> = {}) {
  const client = {
    id: randomUUID(),
    user_id: randomUUID(),
    secret_hash: hashToken('secret'),
    client_credentials: true,
    authorization_code: true,
    redirect_uris: ['https://client.example/callback'],
    ...overrides,
  };
  const writes: { sql: string; args: unknown[] }[] = [];
  let consumed = false;
  const manager = {
    query: async (sql: string, args: unknown[] = []) => {
      writes.push({ sql, args });
      if (sql.startsWith('SELECT c.* FROM oauth_clients')) return [client];
      if (sql.startsWith('WITH consumed')) {
        if (consumed || args[4] !== createHash('sha256').update('v'.repeat(43)).digest('base64url'))
          return [];
        consumed = true;
        return [{ user_id: 'human' }];
      }
      if (sql.startsWith('SELECT platform_user_enabled')) return [{ enabled: true }];
      return [];
    },
  };
  const context = {
    run: async (_t: string, _r: unknown, work: (m: unknown) => unknown) => work(manager),
  } as unknown as TenantContext;
  return { service: new OAuthClients(context), client, writes };
}
test('OAuth redirect registration disallows insecure, credential-bearing and fragment URIs', () => {
  validateRedirectUris([
    'https://client.example/callback',
    'http://localhost:8000/callback',
    'http://127.0.0.1/cb',
    'http://[::1]/cb',
  ]);
  for (const uri of [
    'http://client.example/cb',
    'https://client.example/#fragment',
    'https://client.example/#',
    ' https://client.example/callback',
    'https://user:pass@client.example',
    'javascript:alert(1)',
    'not-a-url',
    '//client.example',
    'http://localhost.evil.example',
  ])
    assert.throws(() => validateRedirectUris([uri]), BadRequestException);
});
test('client secret and disabled grants cannot issue tokens', async () => {
  for (const overrides of [{}, { client_credentials: false }]) {
    const { service, client, writes } = fakeClient(overrides);
    await assert.rejects(
      service.token(randomUUID(), {
        client_id: client.id,
        client_secret: overrides.client_credentials === false ? 'secret' : 'wrong',
        grant_type: 'client_credentials',
      }),
      overrides.client_credentials === false ? BadRequestException : UnauthorizedException,
    );
    assert.equal(
      writes.some((w) => w.sql.startsWith('INSERT INTO auth_tokens')),
      false,
    );
  }
});
test('OAuth client credentials issue a bounded token linked to the client principal', async () => {
  const { service, client, writes } = fakeClient();
  const result = await service.token(randomUUID(), {
    client_id: client.id,
    client_secret: 'secret',
    grant_type: 'client_credentials',
  });
  assert.match(result.access_token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(result.expires_in, 3600);
  const inserted = writes.find((w) => w.sql.startsWith('INSERT INTO auth_tokens'))!;
  assert.equal(inserted.args[0], hashToken(result.access_token));
  assert.equal(inserted.args[2], client.user_id);
  assert.equal(inserted.args[3], client.id);
});
test('authorization code requires the exact redirect and S256 verifier and is consumed once', async () => {
  const { service, client, writes } = fakeClient();
  const body: OAuthTokenBody = {
    client_id: client.id,
    client_secret: 'secret',
    grant_type: 'authorization_code',
    code: randomBytes(32).toString('base64url'),
    redirect_uri: client.redirect_uris[0],
    code_verifier: 'v'.repeat(43),
  };
  await assert.rejects(
    service.token(randomUUID(), { ...body, redirect_uri: 'https://evil.example' }),
    BadRequestException,
  );
  await assert.rejects(
    service.token(randomUUID(), { ...body, code_verifier: 'x'.repeat(43) }),
    BadRequestException,
  );
  await service.token(randomUUID(), body);
  assert.equal(writes.find((w) => w.sql.startsWith('INSERT INTO auth_tokens'))!.args[2], 'human');
  await assert.rejects(service.token(randomUUID(), body), BadRequestException);
});
