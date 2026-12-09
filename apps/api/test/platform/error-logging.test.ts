import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArgumentsHost, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ErrorLoggingFilter } from '../../src/interfaces/http/api-exception.filter';

test('server errors persist stacks and request IDs without exposing request data or stacks in responses', () => {
  const directory = mkdtempSync(join(tmpdir(), 'identitybox-errors-'));
  const previous = process.env.API_ERROR_LOG_FILE;
  process.env.API_ERROR_LOG_FILE = join(directory, 'nested/errors.log');
  try {
    const filter = new ErrorLoggingFilter();
    function invoke(error: Error) {
      let status: number | undefined, body: unknown;
      const headers: Record<string, string> = {};
      const response = {
        headersSent: false,
        setHeader: (key: string, value: string) => {
          headers[key] = value;
        },
        status: (value: number) => {
          status = value;
          return response;
        },
        json: (value: unknown) => {
          body = value;
        },
      };
      const request = {
        method: 'POST',
        route: { path: '/api/applications/:id/aggregate' },
        userId: 'user',
        url: '/api/applications/private-id/aggregate?token=secret',
        body: { password: 'secret' },
        headers: { authorization: 'secret' },
      };
      filter.catch(error, {
        switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
      } as unknown as ArgumentsHost);
      return { status, body, headers };
    }
    const error = new Error('Unexpected failure');
    Object.assign(error, { parameters: ['secret'] });
    const result = invoke(error);
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, { statusCode: 500, message: 'Internal server error' });
    const first = JSON.parse(readFileSync(process.env.API_ERROR_LOG_FILE, 'utf8'));
    assert.equal(first.stack, error.stack);
    assert.equal(first.requestId, result.headers['X-Request-Id']);
    assert.equal(first.route, '/api/applications/:id/aggregate');
    assert.equal(first.userId, 'user');
    assert.ok(first.timestamp);
    const unavailable = invoke(new ServiceUnavailableException('Runner unavailable'));
    assert.equal(unavailable.status, 503);
    const invalid = invoke(new BadRequestException('Invalid configuration'));
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, new BadRequestException('Invalid configuration').getResponse());
    const contents = readFileSync(process.env.API_ERROR_LOG_FILE, 'utf8');
    assert.equal(contents.trim().split('\n').length, 2);
    assert.ok(!contents.includes('secret'));
    assert.ok(!contents.includes('private-id'));
  } finally {
    if (previous === undefined) delete process.env.API_ERROR_LOG_FILE;
    else process.env.API_ERROR_LOG_FILE = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});
