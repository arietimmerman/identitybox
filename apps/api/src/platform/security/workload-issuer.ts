import { ServiceUnavailableException } from '@nestjs/common';
import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto';
import { assertExternalExecution } from '../database/tenant-runtime';

function signingMaterial() {
  try {
    const origin = new URL(process.env.APP_ORIGIN!);
    if (
      origin.protocol !== 'https:' ||
      origin.username ||
      origin.password ||
      origin.pathname !== '/' ||
      origin.search ||
      origin.hash
    )
      throw new Error();
    const key = createPrivateKey(Buffer.from(process.env.WORKLOAD_IDENTITY_SIGNING_KEY!, 'base64'));
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
      throw new Error();
    const publicKey = createPublicKey(key);
    const kid = createHash('sha256')
      .update(publicKey.export({ type: 'spki', format: 'der' }))
      .digest('base64url');
    return { issuer: `${origin.origin}/auth/workload`, key, kid, publicKey };
  } catch {
    throw new ServiceUnavailableException('Workload identity issuer is not configured');
  }
}

export function workloadDiscovery() {
  const { issuer } = signingMaterial();
  return {
    issuer,
    jwks_uri: `${issuer}/jwks`,
    id_token_signing_alg_values_supported: ['RS256'],
    subject_types_supported: ['public'],
    response_types_supported: ['id_token'],
  };
}
export function workloadJwks() {
  const { publicKey, kid } = signingMaterial();
  return { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] };
}

/** No public minting endpoint: callers must already be executing a production tenant job. */
export function issueWorkloadAssertion(tenant: string, subject: string, audience: string): string {
  assertExternalExecution(tenant);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenant))
    throw new ServiceUnavailableException('Invalid workload identity');
  if (!subject || subject.length > 600 || !audience || audience.length > 600)
    throw new ServiceUnavailableException('Invalid workload claims');
  const { issuer, key, kid } = signingMaterial();
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'RS256', typ: 'JWT', kid })}.${encode({ iss: issuer, sub: subject, aud: audience, iat: now, nbf: now - 30, exp: now + 300, jti: randomUUID() })}`;
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`;
}
