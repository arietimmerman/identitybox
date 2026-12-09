import { tenantRuntime, assertExternalExecution } from '../database/tenant-runtime';
import { BadRequestException } from '@nestjs/common';
import { decryptSecret, encryptSecret } from './oidc-security';

export interface CredentialReference {
  provider: string;
  secret: string;
}
export interface CredentialProvider {
  tenantId: string;
  type: 'azure-key-vault' | 'aws-secrets-manager' | 'google-secret-manager';
  secrets: Record<string, string>;
  vaultUrl?: string;
  region?: string;
}
const marker = 'external:v1:';
const failure = () =>
  new BadRequestException(
    'External credential unavailable; check provider configuration and access',
  );

/** Deployment-owned allowlists prevent tenant administrators from using the runtime identity
 * to read arbitrary secrets. Secret names in requests are aliases, never URLs or resource IDs. */
export function credentialTarget(
  tenant: string,
  reference: unknown,
): {
  provider: CredentialProvider;
  name: string;
} {
  try {
    const ref = reference as CredentialReference;
    if (
      !ref ||
      typeof ref !== 'object' ||
      typeof ref.provider !== 'string' ||
      typeof ref.secret !== 'string' ||
      Object.keys(ref).some((k) => !['provider', 'secret'].includes(k)) ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(ref.provider) ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(ref.secret)
    )
      throw failure();
    const runtime = tenantRuntime.getStore();
    if (
      runtime?.tenantId === tenant &&
      runtime.credentialProviderLinks != null &&
      !Object.hasOwn(runtime.credentialProviderLinks, ref.provider)
    )
      throw failure();
    const providers = JSON.parse(process.env.CREDENTIAL_PROVIDERS ?? '{}');
    if (!Object.hasOwn(providers, ref.provider)) throw failure();
    const provider = providers[ref.provider] as CredentialProvider;
    if (
      provider.tenantId !== tenant ||
      !provider.secrets ||
      !Object.hasOwn(provider.secrets, ref.secret)
    )
      throw failure();
    const name = provider.secrets[ref.secret];
    if (typeof name !== 'string' || !name || name.length > 2048) throw failure();
    if (provider.type === 'azure-key-vault') {
      const url = new URL(provider.vaultUrl!);
      if (
        url.protocol !== 'https:' ||
        !/^[a-z0-9-]+\.vault\.azure\.net$/.test(url.hostname) ||
        url.port ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash ||
        !/^[a-zA-Z0-9-]+$/.test(name)
      )
        throw failure();
    } else if (provider.type === 'aws-secrets-manager') {
      if (!/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(provider.region ?? '')) throw failure();
    } else if (provider.type === 'google-secret-manager') {
      if (
        !/^projects\/[a-zA-Z0-9_-]+\/secrets\/[a-zA-Z0-9_-]+\/versions\/(?:[0-9]+|latest)$/.test(
          name,
        )
      )
        throw failure();
    } else throw failure();
    return { provider, name };
  } catch {
    throw failure();
  }
}

export function encryptCredentialReference(
  tenant: string,
  application: string,
  reference: CredentialReference,
) {
  credentialTarget(tenant, reference);
  return marker + encryptSecret(JSON.stringify(reference), `application:${tenant}:${application}`);
}

export async function readExternalCredential(
  provider: CredentialProvider,
  name: string,
): Promise<string | undefined> {
  if (provider.type === 'azure-key-vault') {
    const [{ DefaultAzureCredential }, { SecretClient }] = await Promise.all([
      import('@azure/identity'),
      import('@azure/keyvault-secrets'),
    ]);
    const client = new SecretClient(provider.vaultUrl!, new DefaultAzureCredential(), {
      retryOptions: { maxRetries: 0 },
    });
    return (await client.getSecret(name, { abortSignal: AbortSignal.timeout(15000) })).value;
  }
  if (provider.type === 'aws-secrets-manager') {
    const { SecretsManagerClient, GetSecretValueCommand } = await import(
      '@aws-sdk/client-secrets-manager'
    );
    const client = new SecretsManagerClient({ region: provider.region, maxAttempts: 1 });
    try {
      const result = await client.send(new GetSecretValueCommand({ SecretId: name }), {
        abortSignal: AbortSignal.timeout(15000),
      });
      return (
        result.SecretString ??
        (result.SecretBinary ? Buffer.from(result.SecretBinary).toString('utf8') : undefined)
      );
    } finally {
      client.destroy();
    }
  }
  const { SecretManagerServiceClient } = await import('@google-cloud/secret-manager');
  const client = new SecretManagerServiceClient();
  try {
    const [result] = await client.accessSecretVersion({ name }, { timeout: 15000, retry: null });
    const data = result.payload?.data;
    return typeof data === 'string'
      ? Buffer.from(data, 'base64').toString('utf8')
      : data
        ? Buffer.from(data).toString('utf8')
        : undefined;
  } finally {
    await client.close();
  }
}

/** No persistent value cache: an unversioned reference sees rotation on the next operation. */
export async function resolveApplicationCredential(
  value: string,
  binding: string,
  read = readExternalCredential,
): Promise<string> {
  assertExternalExecution(/^application:([^:]+):/.exec(binding)?.[1] ?? '');
  if (!value.startsWith(marker)) return decryptSecret(value, binding);
  try {
    const match = /^application:([^:]+):([^:]+)$/.exec(binding);
    if (!match) throw failure();
    const reference = JSON.parse(decryptSecret(value.slice(marker.length), binding));
    const { provider, name } = credentialTarget(match[1], reference);
    const secret = await read(provider, name);
    if (!secret || Buffer.byteLength(secret, 'utf8') > 65536) throw failure();
    return secret;
  } catch {
    throw failure();
  }
}
