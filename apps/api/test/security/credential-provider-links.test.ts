import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CredentialProvidersController } from '../../src/modules/applications/credential-providers.operations';

test('provider links preserve legacy defaults, revoke explicitly and reject cross-tenant providers', async () => {
  const old = process.env.CREDENTIAL_PROVIDERS;
  process.env.CREDENTIAL_PROVIDERS = JSON.stringify({
    azure: {
      tenantId: 'a',
      type: 'azure-key-vault',
      vaultUrl: 'https://example.vault.azure.net',
      secrets: { password: 'private-native-name' },
    },
    foreign: { tenantId: 'b', type: 'aws-secrets-manager', secrets: { other: 'other' } },
  });
  const row = { credentialProviderLinks: null as Record<string, string> | null };
  const actors: string[] = [];
  const manager = {
    findOneByOrFail: async () => row,
    findOneOrFail: async () => row,
    update: async (_entity: unknown, _where: unknown, update: typeof row) =>
      Object.assign(row, update),
  };
  const context = {
    run: async (
      _tenant: string,
      _request: unknown,
      work: (m: typeof manager) => unknown,
      actor?: string,
    ) => {
      if (actor) actors.push(actor);
      return work(manager);
    },
  };
  const controller = new CredentialProvidersController(context as any);
  try {
    const result = await controller.list('a');
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].linked, true);
    assert.deepEqual(result.items[0].secrets, ['password']);
    assert.ok(!JSON.stringify(result).includes('private-native-name'));
    await controller.remove('a', { userId: 'admin' } as any, 'azure');
    assert.equal((await controller.list('a')).items[0].linked, false);
    await assert.rejects(
      controller.link('a', { userId: 'admin' } as any, 'foreign', { name: 'Foreign' }),
      /approved for this tenant/,
    );
    await controller.link('a', { userId: 'admin' } as any, 'azure', { name: 'Production vault' });
    assert.equal((await controller.list('a')).items[0].name, 'Production vault');
    assert.deepEqual(actors, ['admin', 'admin', 'admin']);
  } finally {
    if (old === undefined) delete process.env.CREDENTIAL_PROVIDERS;
    else process.env.CREDENTIAL_PROVIDERS = old;
  }
});
