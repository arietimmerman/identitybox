import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { externalUrl, externalLookup } from '../../../../../platform/security/connector-network';
import { Client, FilterParser, type SearchOptions, type SearchResult } from 'ldapts';
import {
  BasicConnector,
  type ConnectorContext,
  type ConnectorDefinition,
  type ProvisionCommand,
} from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { batchInventory, sampleInventory } from '../../inventory-batches';
import type { RemoteAction } from '../../remote-config';
import { account } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

export interface DirectoryClient {
  bind(dn: string, password: string): Promise<void>;
  searchPaginated(base: string, options: SearchOptions): AsyncIterable<SearchResult>;
  unbind(): Promise<void>;
}
export type DirectoryFactory = (url: string) => DirectoryClient;
/** Exact endpoint approval is deployment-owned; tenants cannot turn this into an arbitrary TCP client. */
export function approvedLdapUrl(value: string) {
  let url: URL;
  try {
    url = externalUrl(value, 'ldaps:');
  } catch {
    throw new BadRequestException('Invalid LDAPS URL');
  }
  if (
    url.protocol !== 'ldaps:' ||
    !url.hostname ||
    url.username ||
    url.password ||
    !['', '/'].includes(url.pathname) ||
    url.search ||
    url.hash
  )
    throw new BadRequestException('Use an LDAPS endpoint without credentials or a path');
  const approved = (process.env.LDAP_ALLOWED_ENDPOINTS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    !approved.includes(url.origin === 'null' ? `ldaps://${url.host}` : url.origin) &&
    !approved.includes(url.href.replace(/\/$/, ''))
  )
    throw new BadRequestException(
      'The operator must approve this endpoint in LDAP_ALLOWED_ENDPOINTS',
    );
  return `ldaps://${url.host}`;
}
const text = (value: unknown): string => {
  const first = Array.isArray(value) ? value[0] : value;
  return Buffer.isBuffer(first)
    ? first.toString('base64url')
    : typeof first === 'string'
      ? first
      : '';
};
const attribute = (row: Record<string, unknown>, name: string) =>
  Object.entries(row).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
const normalizedAttributes = (row: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      Buffer.isBuffer(value)
        ? value.toString('base64url')
        : Array.isArray(value)
          ? value.map((v) => (Buffer.isBuffer(v) ? v.toString('base64url') : v))
          : value,
    ]),
  );
const canonicalDn = (value: string) => value.trim().toLowerCase();

export class LdapConnector extends BasicConnector {
  readonly definition: ConnectorDefinition = {
    id: 'ldap',
    label: manifest.label,
    version: 1,
    parent: { id: 'basic', version: 1 },
  };
  private readonly config: SettingsConfig;
  private readonly url: string;
  constructor(
    config: SettingsConfig,
    private readonly context: ConnectorContext,
    private readonly factory: DirectoryFactory = (url) =>
      new Client({
        url,
        timeout: 30000,
        connectTimeout: 10000,
        tlsOptions: { minVersion: 'TLSv1.2', rejectUnauthorized: true, lookup: externalLookup },
      }),
  ) {
    super();
    this.config = structuredClone(config);
    this.url = approvedLdapUrl(config.settings.url);
    for (const field of ['userFilter', 'groupFilter']) {
      try {
        FilterParser.parseString(config.settings[field]);
      } catch {
        throw new BadRequestException('Invalid directory search filter');
      }
    }
    for (const field of ['idAttribute', 'usernameAttribute', 'memberAttribute'])
      if (
        !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(config.settings[field]) ||
        /^(userPassword|unicodePwd|supplementalCredentials|dBCSPwd|ntPwdHistory|lmPwdHistory)$/i.test(
          config.settings[field],
        )
      )
        throw new BadRequestException('Invalid LDAP attribute');
  }
  override get requiresCredential() {
    return true;
  }
  get sourceIdentity() {
    const s = this.config.settings;
    return JSON.stringify([
      this.url,
      s.usersBase,
      s.groupsBase,
      s.userFilter,
      s.groupFilter,
      s.idAttribute,
    ]);
  }
  supports(action: RemoteAction, accountType = 'user') {
    return action === 'aggregate' && accountType === 'user';
  }
  async provision(_command: ProvisionCommand): Promise<null> {
    throw new BadRequestException('LDAP inventory connector is read-only');
  }
  override async sampleAccounts() {
    return sampleInventory(this.inventory(true));
  }
  async *aggregate() {
    yield* batchInventory(this.inventory(false));
  }
  private async *inventory(sample: boolean): AsyncGenerator<InventoryBatch> {
    if (!this.context.secret)
      throw new BadRequestException('Configure the directory bind password');
    // Recheck deployment approval for each run; removing approval immediately stops new jobs.
    const client = this.factory(approvedLdapUrl(this.config.settings.url));
    const s = this.config.settings;
    let bytes = 0;
    const deadline = Date.now() + 60 * 60 * 1000;
    const read = async function* (base: string, filter: string, attributes: string[]) {
      let pages = 0;
      for await (const page of client.searchPaginated(base, {
        scope: 'sub',
        filter,
        attributes,
        explicitBufferAttributes:
          s.idAttribute.toLowerCase() === 'objectguid' ? [s.idAttribute] : [],
        paged: { pageSize: 500 },
        timeLimit: 30,
      })) {
        if (++pages > 100000 || Date.now() > deadline || page.searchReferences.length)
          throw new BadGatewayException('LDAP search incomplete or timed out');
        if (Buffer.byteLength(JSON.stringify(page.searchEntries)) > 10 * 1024 * 1024)
          throw new BadGatewayException('LDAP inventory exceeds 100 MiB');
        // AD ranged attributes mean the server truncated a group's membership list.
        if (page.searchEntries.some((e) => Object.keys(e).some((key) => /;range=/i.test(key))))
          throw new BadGatewayException('LDAP ranged attributes require a narrower group scope');
        yield* page.searchEntries;
        if (sample) break;
      }
    };
    try {
      await client.bind(s.bindDn, this.context.secret);
      for await (const row of read(s.usersBase, s.userFilter, [
        s.idAttribute,
        s.usernameAttribute,
        'cn',
        'givenName',
        'sn',
        'mail',
        'department',
        'title',
        'manager',
        'userAccountControl',
      ])) {
        const normalized = normalizedAttributes(row);
        const flags = text(attribute(row, 'userAccountControl'));
        const user = account(
          normalized,
          text(attribute(row, s.idAttribute)),
          text(attribute(row, s.usernameAttribute)),
          /^\d+$/.test(flags) ? ((Number(flags) & 2) !== 0 ? 'disabled' : 'active') : 'unknown',
        );
        user.aliases = [canonicalDn(row.dn)];
        yield { accounts: [user], authorizations: [], memberships: [] };
      }
      if (!sample)
        for await (const row of read(s.groupsBase, s.groupFilter, [
          s.idAttribute,
          'cn',
          s.memberAttribute,
        ])) {
          const id = text(attribute(row, s.idAttribute));
          yield {
            accounts: [],
            memberships: [],
            authorizations: [
              {
                externalId: id,
                name: text(attribute(row, 'cn')) || id,
                kind: 'group',
                attributes: normalizedAttributes(row),
              },
            ],
          };
          const members = attribute(row, s.memberAttribute);
          for (const dn of Array.isArray(members) ? members : members ? [members] : []) {
            if (typeof dn !== 'string' || !dn.includes('='))
              throw new BadGatewayException('LDAP memberships must contain user DNs');
            yield {
              accounts: [],
              authorizations: [],
              memberships: [
                {
                  account: canonicalDn(dn),
                  accountIsAlias: true,
                  authorization: id,
                  skipUnknownAccount: true,
                },
              ],
            };
          }
        }
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      // LDAP errors can contain bind DNs and server details; keep them out of HTTP messages.
      throw new BadGatewayException(
        'LDAP bind or search failed; verify credentials, TLS trust and search settings',
      );
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }
}
