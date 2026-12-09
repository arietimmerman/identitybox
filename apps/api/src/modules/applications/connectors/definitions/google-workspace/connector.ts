import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import {
  ApiConnector,
  acquireToken,
  credentialObject,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { account, nextPage, rows } from '../http-source';
import { signedAssertion } from '../oauth-assertion';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

const userFields = [
  'primaryEmail',
  'name',
  'password',
  'hashFunction',
  'changePasswordAtNextLogin',
  'suspended',
  'orgUnitPath',
  'recoveryEmail',
  'recoveryPhone',
  'externalIds',
  'organizations',
  'phones',
  'addresses',
  'relations',
  'locations',
  'customSchemas',
  'includeInGlobalAddressList',
  'ipWhitelisted',
  'agreedToTerms',
  'archived',
];
export class GoogleWorkspaceConnector extends ApiConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (!/^C[a-zA-Z0-9]{1,100}$/.test(config.settings.customerId))
      throw new BadRequestException('Enter the actual Google customer ID');
    if (config.settings.delegatedAdmin && !/^[^@\s]+@[^@\s]+$/.test(config.settings.delegatedAdmin))
      throw new BadRequestException('Invalid delegated administrator email');
    super(manifest, config, context, 'https://admin.googleapis.com/admin/directory/v1');
  }
  protected override async authentication() {
    const credential = credentialObject(this.context.secret);
    if (
      credential.type !== 'service_account' ||
      typeof credential.client_email !== 'string' ||
      !/^[^@\s]+@[^@\s]+\.gserviceaccount\.com$/.test(credential.client_email)
    )
      throw new BadRequestException('Configure a Google service-account JSON key');
    const url = 'https://oauth2.googleapis.com/token';
    const assertion = await signedAssertion(
      credential.private_key,
      credential.client_email,
      url,
      {
        scope:
          'https://www.googleapis.com/auth/admin.directory.user https://www.googleapis.com/auth/admin.directory.group https://www.googleapis.com/auth/admin.directory.group.member',
        ...(this.settings.delegatedAdmin ? { sub: this.settings.delegatedAdmin } : {}),
      },
      credential.private_key_id,
    );
    const access = await acquireToken(
      url,
      new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      this.context.transport,
    );
    return { Authorization: `Bearer ${access}` };
  }
  protected override async session() {
    const session = await super.session();
    // Writes have no customer parameter. Verify the credential can read the pinned customer first.
    const probe = responseObject(
      (
        await session.request({
          path: `users?customer=${encodeURIComponent(this.settings.customerId)}&maxResults=1&projection=basic`,
          method: 'GET',
        })
      ).body,
    );
    if (!Array.isArray(probe.users) && probe.kind !== 'admin#directory#users')
      throw new BadGatewayException('Invalid Google customer verification response');
    for (const user of rows(probe.users ?? []))
      if (user.customerId && user.customerId !== this.settings.customerId)
        throw new BadGatewayException('Google credential customer mismatch');
    return session;
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'primaryEmail';
  }
  override get canReadMembership() {
    return true;
  }
  private async *collection(session: ApiSession, resource: string, key: string, sample = false) {
    const seen = new Set<string>();
    let token: string | undefined;
    do {
      const query = new URLSearchParams({
        maxResults: '100',
        ...(resource === 'users' || resource === 'groups'
          ? { customer: this.settings.customerId }
          : {}),
        ...(token ? { pageToken: token } : {}),
      });
      const body = responseObject(
        (await session.request({ path: `${resource}?${query}`, method: 'GET' })).body,
      );
      // Directory API omits its collection key for an empty collection.
      if (body[key] === undefined && body.kind !== `admin#directory#${key}`)
        throw new BadGatewayException('Invalid Google directory list response');
      const pageRows = rows(body[key] ?? []);
      yield* sample ? pageRows.slice(0, 100) : pageRows;
      if (sample) break;
      token = nextPage(body.nextPageToken, seen);
    } while (token);
    return;
  }
  protected async *read(sample: boolean, session: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const row of this.collection(session, 'users', 'users', sample)) {
      const { password: _password, hashFunction: _hash, ...attributes } = row;
      yield {
        accounts: [
          account(
            attributes,
            row.id,
            row.primaryEmail,
            row.suspended === true || row.archived === true
              ? 'disabled'
              : row.suspended === false
                ? 'active'
                : 'unknown',
          ),
        ],
        authorizations: [],
        memberships: [],
      };
    }
    if (sample) return;
    for await (const group of this.collection(session, 'groups', 'groups')) {
      const id = String(group.id);
      encodedId(id);
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: id,
            name: group.name || group.email || id,
            kind: 'group',
            attributes: group,
          },
        ],
        memberships: [],
      };
      for await (const member of this.collection(
        session,
        `groups/${encodedId(id)}/members`,
        'members',
      )) {
        encodedId(member.id);
        if (member.type === 'USER')
          yield {
            accounts: [],
            authorizations: [],
            memberships: [{ account: member.id, skipUnknownAccount: true, authorization: id }],
          };
      }
    }
    return;
  }
  override async findAccount(username: string) {
    const response = await (
      await this.session()
    ).request({ path: `users/${encodedId(username)}`, method: 'GET' }, { missingOkay: true });
    if (response.status === 404) return null;
    const body = responseObject(response.body);
    if (body.customerId && body.customerId !== this.settings.customerId)
      throw new BadRequestException('Account belongs to another Google customer');
    encodedId(body.id);
    return body.id as string;
  }
  override async readMembership(accountId: string, entitlementId: string) {
    const response = await (
      await this.session()
    ).request(
      { path: `groups/${encodedId(entitlementId)}/members/${encodedId(accountId)}`, method: 'GET' },
      { missingOkay: true },
    );
    if (response.status === 404) return false;
    if (responseObject(response.body).id !== accountId)
      throw new BadGatewayException('Google membership account ID mismatch');
    return true;
  }
  protected async write(command: ProvisionCommand, session: ApiSession) {
    const { action, externalId, entitlementId } = command;
    const user = action === 'create' ? '' : encodedId(externalId);
    if (action === 'assign' || action === 'unassign') {
      const path = `groups/${encodedId(entitlementId)}/members${action === 'unassign' ? `/${user}` : ''}`;
      if (
        action === 'assign' &&
        (await session.request({ path: `${path}/${user}`, method: 'GET' }, { missingOkay: true }))
          .status !== 404
      )
        return null;
      await this.send(
        session,
        {
          path,
          method: action === 'assign' ? 'POST' : 'DELETE',
          ...(action === 'assign' ? { body: { id: externalId, role: 'MEMBER' } } : {}),
        },
        command,
        action === 'unassign',
      );
      return null;
    }
    const attributes =
      action === 'delete' ? undefined : selectAttributes(command.attributes, userFields);
    const body =
      action === 'enable'
        ? { ...attributes, suspended: false, archived: false }
        : action === 'disable'
          ? { ...attributes, suspended: true }
          : attributes;
    if (action === 'create' && (!body?.primaryEmail || !body.name || !body.password))
      throw new BadRequestException(
        'Google account creation requires primaryEmail, name and password',
      );
    const response = await this.send(
      session,
      {
        path: action === 'create' ? 'users' : `users/${user}`,
        method: action === 'create' ? 'POST' : action === 'delete' ? 'DELETE' : 'PATCH',
        ...(body ? { body } : {}),
      },
      command,
      action === 'delete',
    );
    if (action !== 'create') return null;
    const result = responseObject(response.body);
    encodedId(result.id);
    return { id: result.id, primaryEmail: result.primaryEmail };
  }
}
