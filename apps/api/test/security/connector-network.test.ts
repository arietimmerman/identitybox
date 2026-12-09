import { readFileSync, readdirSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import dns from 'node:dns/promises';
import { approvedLdapUrl } from '../../src/modules/applications/connectors/definitions/ldap/connector';
import os from 'node:os';
import {
  externalAddress,
  externalUrl,
  externalLookup,
  externalFetch,
} from '../../src/platform/security/connector-network';

const resolve = (hostname: string) =>
  new Promise<unknown>((accept, reject) =>
    externalLookup(hostname, { all: true }, (error, addresses) =>
      error ? reject(error) : accept(addresses),
    ),
  );

test('customer URLs reject private, metadata, mapped, alternate and local addresses in production even with OIDC localhost flag', async () => {
  const old = { ...process.env };
  process.env.NODE_ENV = 'production';
  process.env.OIDC_ALLOW_LOCALHOST = 'true';
  process.env.APP_ORIGIN = 'https://identitybox.example';
  try {
    for (const host of [
      'localhost',
      'foo.localhost',
      '127.1',
      '2130706433',
      '0x7f000001',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.100.100.200',
      '0.0.0.0',
      '[::1]',
      '[::ffff:127.0.0.1]',
      '[fc00::1]',
      '[fe80::1]',
      'identitybox.example',
    ]) {
      assert.throws(() => externalUrl(`https://${host}/`), host);
      await assert.rejects(externalFetch(`https://${host}/`));
    }
    for (const url of [
      'http://example.com',
      'file:///etc/passwd',
      'https://user:pass@example.com',
      'https://example.com/#fragment',
    ])
      assert.throws(() => externalUrl(url));
    assert.equal(externalUrl('https://api.example.com/path').hostname, 'api.example.com');
    assert.throws(() => externalUrl('ldaps://8.8.8.8', 'ldaps:'));
  } finally {
    process.env = old;
  }
});

test('socket lookup blocks mixed DNS, rebinding and public addresses belonging to this deployment', async () => {
  const old = { ...process.env };
  process.env.APP_ORIGIN = 'https://identitybox.example';
  delete process.env.PUBLIC_ORIGIN;
  let destination = ['8.8.8.8'];
  mock.method(dns, 'lookup', async (host: string) =>
    (host === 'identitybox.example' ? ['9.9.9.9'] : destination).map((address) => ({
      address,
      family: 4,
    })),
  );
  mock.method(os, 'networkInterfaces', () => ({ eth0: [{ address: '1.1.1.1' }] }));
  try {
    assert.equal(externalAddress('1.1.1.1'), false);
    assert.deepEqual(await resolve('external.example'), [{ address: '8.8.8.8', family: 4 }]);
    for (destination of [['8.8.8.8', '10.0.0.1'], ['127.0.0.1'], ['9.9.9.9'], ['1.1.1.1'], []])
      await assert.rejects(resolve('external.example'));
    destination = ['9.9.9.9'];
    await assert.rejects(externalFetch('https://9.9.9.9'));
    destination = ['127.0.0.1'];
    await assert.rejects(externalFetch('https://external.example'));
    mock.method(dns, 'lookup', async () => {
      throw new Error('DNS unavailable');
    });
    await assert.rejects(resolve('external.example'));
  } finally {
    process.env = old;
    mock.restoreAll();
  }
});

test('LDAP approval cannot authorize internal addresses or the application host', () => {
  const old = { ...process.env };
  process.env.APP_ORIGIN = 'https://identitybox.example';
  try {
    for (const host of [
      '127.0.0.1',
      '10.0.0.1',
      '[::1]',
      '169.254.169.254',
      'identitybox.example',
    ]) {
      process.env.LDAP_ALLOWED_ENDPOINTS = `ldaps://${host}`;
      assert.throws(() => approvedLdapUrl(`ldaps://${host}`));
    }
    process.env.LDAP_ALLOWED_ENDPOINTS = 'ldaps://directory.example';
    assert.equal(approvedLdapUrl('ldaps://directory.example'), 'ldaps://directory.example');
  } finally {
    process.env = old;
  }
});

test('connector transports never default to unrestricted fetch', () => {
  const directory = resolvePath(process.cwd(), 'src/modules/applications/connectors');
  for (const filename of readdirSync(directory, { recursive: true }) as string[]) {
    if (!filename.endsWith('.ts')) continue;
    const source = readFileSync(resolvePath(directory, filename), 'utf8');
    assert.doesNotMatch(source, /(?:=|defaultTransport:)\s*fetch\b|\bfetch\s*\(/, filename);
  }
});

test('local development allows HTTP, private addresses and self destinations without resolving the public origin', async () => {
  const old = { ...process.env };
  process.env.NODE_ENV = 'development';
  process.env.APP_ORIGIN = 'https://identitybox.example';
  mock.method(dns, 'lookup', async (hostname: string) => {
    assert.equal(hostname, 'localhost');
    return [{ address: '127.0.0.1', family: 4 }];
  });
  try {
    for (const url of [
      'http://localhost:5173',
      'http://10.0.0.1',
      'https://identitybox.example',
      'https://[::1]',
    ])
      assert.equal(externalUrl(url).href, new URL(url).href);
    assert.equal(externalAddress('127.0.0.1'), true);
    assert.equal(externalUrl('ldaps://127.0.0.1', 'ldaps:').hostname, '127.0.0.1');
    assert.deepEqual(await resolve('localhost'), [{ address: '127.0.0.1', family: 4 }]);
    for (const mode of ['production', 'test', '']) {
      process.env.NODE_ENV = mode;
      assert.throws(() => externalUrl('http://localhost:5173'));
      assert.equal(externalAddress('127.0.0.1'), false);
    }
  } finally {
    process.env = old;
    mock.restoreAll();
  }
});
