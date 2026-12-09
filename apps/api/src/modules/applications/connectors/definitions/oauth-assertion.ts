import { BadRequestException } from '@nestjs/common';
import { importPKCS8, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
/** Claim destinations/scopes are chosen by the trusted adapter, not the uploaded credential file. */
export async function signedAssertion(
  privateKey: unknown,
  issuer: string,
  audience: string,
  claims: Record<string, string>,
  keyId?: string,
): Promise<string> {
  if (
    typeof privateKey !== 'string' ||
    privateKey.length > 16384 ||
    !privateKey.includes('BEGIN PRIVATE KEY')
  )
    throw new BadRequestException('Configure a PKCS#8 RSA private key');
  try {
    const key = await importPKCS8(privateKey, 'RS256');
    return await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', ...(keyId ? { kid: keyId } : {}) })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('5m')
      .setJti(randomUUID())
      .sign(key);
  } catch {
    throw new BadRequestException('Unable to sign the OAuth credential assertion');
  }
}
