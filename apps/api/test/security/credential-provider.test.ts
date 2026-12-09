import { tenantRuntime } from '../../src/platform/database/tenant-runtime';
import 'reflect-metadata';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  credentialTarget,
  encryptCredentialReference,
  resolveApplicationCredential as resolveCredential,
} from '../../src/platform/security/credential-provider';
import { encryptSecret } from '../../src/platform/security/oidc-security';
const resolveApplicationCredential: typeof resolveCredential = (value, binding, read) =>
  tenantRuntime.run({ tenantId: binding.split(':')[1], mode: 'production' }, () =>
    resolveCredential(value, binding, read),
  );
const previous = {
  providers: process.env.CREDENTIAL_PROVIDERS,
  key: process.env.OIDC_ENCRYPTION_KEY,
};
after(() => {
  if (previous.providers === undefined) delete process.env.CREDENTIAL_PROVIDERS;
  else process.env.CREDENTIAL_PROVIDERS = previous.providers;
  if (previous.key === undefined) delete process.env.OIDC_ENCRYPTION_KEY;
  else process.env.OIDC_ENCRYPTION_KEY = previous.key;
});
process.env.OIDC_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
const providers = {
  azure: {
    tenantId: 'tenant-a',
    type: 'azure-key-vault',
    vaultUrl: 'https://example.vault.azure.net',
    secrets: { connector: 'app-secret' },
  },
  aws: {
    tenantId: 'tenant-a',
    type: 'aws-secrets-manager',
    region: 'eu-west-1',
    secrets: { connector: 'tenant-a/application' },
  },
  google: {
    tenantId: 'tenant-a',
    type: 'google-secret-manager',
    secrets: { connector: 'projects/example/secrets/application/versions/latest' },
  },
};
process.env.CREDENTIAL_PROVIDERS = JSON.stringify(providers);
const reference = { provider: 'azure', secret: 'connector' };
const binding = 'application:tenant-a:app-a';
test('existing locally encrypted credentials retain literal values', async () => {
  const literal = 'external:v1:literal password';
  assert.equal(
    await resolveApplicationCredential(encryptSecret(literal, binding), binding),
    literal,
  );
});
test('all supported providers resolve only deployment allowlisted secret aliases', () => {
  for (const provider of ['azure', 'aws', 'google'])
    assert.ok(credentialTarget('tenant-a', { provider, secret: 'connector' }).name);
});
test('tenant isolation and unknown aliases fail closed', () => {
  for (const [tenant, ref] of [
    ['tenant-b', reference],
    ['tenant-a', { provider: 'azure', secret: 'other' }],
    ['tenant-a', { provider: 'toString', secret: 'connector' }],
    ['tenant-a', { provider: 'azure', secret: 'https://attacker.example' }],
    ['tenant-a', { ...reference, url: 'https://attacker.example' }],
  ] as const) {
    assert.throws(() => credentialTarget(tenant, ref), /External credential unavailable/);
  }
});
test('references are encrypted and bound to tenant and application', async () => {
  const value = encryptCredentialReference('tenant-a', 'app-a', reference);
  assert.ok(!value.includes('connector'));
  await assert.rejects(
    resolveApplicationCredential(value, 'application:tenant-a:app-b'),
    /External credential unavailable/,
  );
  await assert.rejects(
    resolveApplicationCredential(value, 'application:tenant-b:app-a'),
    /External credential unavailable/,
  );
});
test('rotation is visible on each operation without persisting resolved values', async () => {
  const value = encryptCredentialReference('tenant-a', 'app-a', reference);
  let version = 0;
  const read = async () => `rotated-${++version}`;
  assert.equal(await resolveApplicationCredential(value, binding, read), 'rotated-1');
  assert.equal(await resolveApplicationCredential(value, binding, read), 'rotated-2');
});
test('upstream errors and malformed or empty payloads are sanitized', async () => {
  const value = encryptCredentialReference('tenant-a', 'app-a', reference);
  for (const read of [
    async () => {
      throw new Error('sensitive-secret');
    },
    async () => '',
    async () => undefined,
    async () => 'a'.repeat(65537),
  ]) {
    await assert.rejects(resolveApplicationCredential(value, binding, read), (error) => {
      assert.match(String(error), /External credential unavailable/);
      assert.ok(!String(error).includes('sensitive-secret'));
      return true;
    });
  }
  await assert.rejects(
    resolveApplicationCredential('external:v1:invalid', binding),
    /External credential unavailable/,
  );
});
test('removing provider access revokes existing references immediately', async () => {
  const value = encryptCredentialReference('tenant-a', 'app-a', reference);
  process.env.CREDENTIAL_PROVIDERS = '{}';
  try {
    await assert.rejects(
      resolveApplicationCredential(value, binding, async () => 'never-read'),
      /External credential unavailable/,
    );
  } finally {
    process.env.CREDENTIAL_PROVIDERS = JSON.stringify(providers);
  }
});
test('malformed deployment settings fail closed', () => {
  for (const setting of [
    'invalid json',
    'null',
    JSON.stringify({ azure: { ...providers.azure, vaultUrl: 'https://127.0.0.1' } }),
  ]) {
    process.env.CREDENTIAL_PROVIDERS = setting;
    try {
      assert.throws(
        () => credentialTarget('tenant-a', reference),
        /External credential unavailable/,
      );
    } finally {
      process.env.CREDENTIAL_PROVIDERS = JSON.stringify(providers);
    }
  }
});

test('removing a provider link blocks existing references before contacting the vault', async () => {
  const value = encryptCredentialReference('tenant-a', 'app-a', reference);
  let reads = 0;
  await tenantRuntime.run(
    { tenantId: 'tenant-a', mode: 'production', credentialProviderLinks: {} },
    async () => {
      assert.throws(
        () => credentialTarget('tenant-a', reference),
        /External credential unavailable/,
      );
      await assert.rejects(
        resolveCredential(value, binding, async () => {
          reads++;
          return 'secret';
        }),
        /External credential unavailable/,
      );
    },
  );
  assert.equal(reads, 0);
  tenantRuntime.run(
    {
      tenantId: 'tenant-a',
      mode: 'production',
      credentialProviderLinks: { azure: 'Production vault' },
    },
    () => {
      assert.equal(credentialTarget('tenant-a', reference).name, 'app-secret');
      assert.throws(
        () => credentialTarget('tenant-b', reference),
        /External credential unavailable/,
      );
    },
  );
});
