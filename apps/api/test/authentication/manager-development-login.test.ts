import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { ManagerController } from '../../src/modules/authentication/manager.controller';
import { MailDelivery } from '../../src/platform/mail/mail-delivery';
import { TenantContext } from '../../src/platform/database/tenant-context';
import { AuthService } from '../../src/modules/authentication/auth.service';
import { hashToken } from '../../src/modules/authentication/auth.context';

test('manager development access fails closed and issues a normal hashed session only in development', async () => {
  const original = process.env.NODE_ENV;
  const queries: { sql: string; values: unknown[] }[] = [];
  const source = {
    transaction: async (work: (manager: unknown) => Promise<void>) =>
      work({ query: async (sql: string, values: unknown[] = []) => queries.push({ sql, values }) }),
  } as unknown as DataSource;
  const controller = new ManagerController(
    source,
    {} as MailDelivery,
    {} as TenantContext,
    {} as AuthService,
    {} as any,
  );
  const req = { ip: '127.0.0.1' } as Request;
  try {
    for (const environment of ['production', 'test', undefined]) {
      if (environment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = environment;
      assert.deepEqual(controller.options(), { developmentLogin: false });
      await assert.rejects(
        controller.developmentLogin({ email: 'owner@example.test' }, req),
        NotFoundException,
      );
    }
    assert.equal(queries.length, 0);
    process.env.NODE_ENV = 'development';
    assert.deepEqual(controller.options(), { developmentLogin: true });
    const result = await controller.developmentLogin({ email: ' Owner@Example.test ' }, req);
    assert.match(result.token, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(queries[0].values, ['owner@example.test']);
    assert.deepEqual(queries[2].values, [
      hashToken(result.token),
      'owner@example.test',
      'session',
      28800,
    ]);
    for (let i = 1; i < 20; i++)
      await controller.developmentLogin({ email: 'owner@example.test' }, req);
    await assert.rejects(
      controller.developmentLogin({ email: 'owner@example.test' }, req),
      /Try again in a minute/,
    );
  } finally {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
});
