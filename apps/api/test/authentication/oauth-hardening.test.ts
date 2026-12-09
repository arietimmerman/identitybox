import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OAuthErrorFilter } from '../../src/platform/security/oauth-error.filter';
import { ApplicationValidationPipe } from '../../src/platform/security/oauth-validation.pipe';
import { OAuthClientBody } from '../../src/modules/authentication/oauth.dto';

test('OAuth rejection diagnostics omit exception details, query strings and credentials', () => {
  const directory = mkdtempSync(join(tmpdir(), 'oauth-log-'));
  const previous = process.env.API_ERROR_LOG_FILE;
  process.env.API_ERROR_LOG_FILE = join(directory, 'errors.log');
  const headers: Record<string, string> = {};
  const response: any = {
    setHeader: (k: string, v: string) => {
      headers[k] = v;
      return response;
    },
    status: () => response,
    json: () => response,
  };
  try {
    new OAuthErrorFilter().catch(new BadRequestException('SECRET-SENTINEL'), {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          path: '/auth/oauth/example/register',
          route: { path: '/auth/oauth/:tenant/register' },
          headers: { authorization: 'SECRET-SENTINEL' },
          body: { client_secret: 'SECRET-SENTINEL' },
          query: { code: 'SECRET-SENTINEL' },
        }),
        getResponse: () => response,
      }),
    } as any);
    const contents = readFileSync(process.env.API_ERROR_LOG_FILE, 'utf8');
    assert.ok(!contents.includes('SECRET-SENTINEL'));
    const record = JSON.parse(contents);
    assert.equal(record.event, 'oauth.rejected');
    assert.equal(record.oauthError, 'invalid_client_metadata');
    assert.equal(record.requestId, headers['X-Request-Id']);
    assert.equal(record.route, '/auth/oauth/:tenant/register');
  } finally {
    if (previous === undefined) delete process.env.API_ERROR_LOG_FILE;
    else process.env.API_ERROR_LOG_FILE = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('OAuth parameter compatibility does not relax management DTO validation', async () => {
  const pipe = new ApplicationValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  await assert.rejects(
    pipe.transform(
      {
        name: 'client',
        enabled: true,
        clientCredentials: true,
        authorizationCode: false,
        redirectUris: [],
        unexpected: 'reject',
      },
      { type: 'body', metatype: OAuthClientBody },
    ),
    BadRequestException,
  );
});
