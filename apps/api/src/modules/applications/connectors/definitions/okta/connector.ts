import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { remoteUrl } from '../../remote-config';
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

export class OktaConnector extends ApiConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    let origin: URL;
    try {
      origin = new URL(config.settings.baseUrl);
    } catch {
      throw new BadRequestException('Invalid Okta organization URL');
    }
    if (
      origin.pathname !== '/' ||
      origin.search ||
      origin.hash ||
      origin.username ||
      origin.password
    )
      throw new BadRequestException('Use an Okta organization URL without a path');
    super(manifest, config, context, `${origin.origin}/api/v1`);
  }
  protected override async authentication() {
    if (this.settings.authMode === 'api-token')
      return { Authorization: `SSWS ${this.context.secret}` };
    const key = credentialObject(this.context.secret);
    const url = `${new URL(this.config.baseUrl).origin}/oauth2/v1/token`;
    const assertion = await signedAssertion(
      key.privateKey,
      this.settings.clientId,
      url,
      { sub: this.settings.clientId },
      key.keyId,
    );
    const access = await acquireToken(
      url,
      new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'okta.users.manage okta.groups.manage',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
      }),
      this.context.transport,
    );
    return { Authorization: `Bearer ${access}` };
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'profile/login';
  }
  override creationLookupValue(attributes: Record<string, unknown>) {
    return super.creationLookupValue(attributes) ?? attributes.login;
  }
  override get canReadMembership() {
    return true;
  }
  private async *collection(session: ApiSession, resource: string, sample = false) {
    const seen = new Set<string>();
    let path: string | undefined = resource;
    do {
      const response = await session.request({ path, method: 'GET' });
      const pageRows = rows(response.body);
      yield* sample ? pageRows.slice(0, 100) : pageRows;
      if (sample) return;
      // Parse only RFC Link entries labelled next, never follow other provider-provided URLs.
      const links = (response.headers.link ?? '').split(/,(?=\s*<)/);
      const link = links.find((value) => /;\s*rel="?next"?(?:\s*;|\s*$)/i.test(value));
      if (link && !/^\s*<[^>]+>/.test(link))
        throw new BadGatewayException('Invalid Okta pagination link');
      path = nextPage(link?.match(/^\s*<([^>]+)>/)?.[1], seen);
      if (path) remoteUrl(this.config.baseUrl, path);
    } while (path);
    return;
  }
  protected async *read(sample: boolean, session: ApiSession): AsyncGenerator<InventoryBatch> {
    for (const path of sample
      ? ['users?limit=100']
      : ['users?limit=100', 'users?limit=100&filter=status%20eq%20%22DEPROVISIONED%22'])
      for await (const row of this.collection(session, path, sample)) {
        const { credentials: _credentials, ...attributes } = row;
        yield {
          accounts: [
            account(
              attributes,
              row.id,
              row.profile?.login,
              row.status === 'ACTIVE'
                ? 'active'
                : ['SUSPENDED', 'DEPROVISIONED', 'STAGED'].includes(row.status)
                  ? 'disabled'
                  : 'unknown',
            ),
          ],
          authorizations: [],
          memberships: [],
        };
      }
    if (sample) return;
    for await (const group of this.collection(session, 'groups?limit=100')) {
      encodedId(group.id);
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: group.id,
            name: group.profile?.name || group.id,
            kind: 'group',
            attributes: group,
          },
        ],
        memberships: [],
      };
      for await (const member of this.collection(
        session,
        `groups/${encodedId(group.id)}/users?limit=100`,
      )) {
        encodedId(member.id);
        yield {
          accounts: [],
          authorizations: [],
          memberships: [{ account: member.id, skipUnknownAccount: true, authorization: group.id }],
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
    const user = responseObject(response.body);
    encodedId(user.id);
    return user.id as string;
  }
  override async readMembership(accountId: string, entitlementId: string) {
    encodedId(accountId);
    for await (const member of this.collection(
      await this.session(),
      `groups/${encodedId(entitlementId)}/users?limit=100`,
    ))
      if (member.id === accountId) return true;
    return false;
  }

  protected async write(command: ProvisionCommand, session: ApiSession) {
    const { action, externalId, entitlementId } = command;
    const id = action === 'create' ? '' : encodedId(externalId);
    if (action === 'assign' || action === 'unassign') {
      const group = responseObject(
        (await session.request({ path: `groups/${encodedId(entitlementId)}`, method: 'GET' })).body,
      );
      if (group.type !== 'OKTA_GROUP')
        throw new BadRequestException('Only Okta-managed group memberships can be changed');
      await this.send(
        session,
        {
          path: `groups/${encodedId(entitlementId)}/users/${id}`,
          method: action === 'assign' ? 'PUT' : 'DELETE',
        },
        command,
        action === 'unassign',
      );
      return null;
    }
    if (action === 'enable' || action === 'disable') {
      if (Object.keys(command.attributes).length)
        throw new BadRequestException(
          'Okta lifecycle operations do not accept profile attributes; use Update account',
        );
      const user = responseObject(
        (await session.request({ path: `users/${id}`, method: 'GET' })).body,
      );
      let operation: string;
      if (action === 'disable') {
        if (user.status === 'SUSPENDED' || user.status === 'DEPROVISIONED') return null;
        if (user.status !== 'ACTIVE')
          throw new BadRequestException('Okta can only suspend an active user');
        operation = 'suspend';
      } else {
        if (user.status === 'ACTIVE') return null;
        operation =
          user.status === 'SUSPENDED'
            ? 'unsuspend'
            : ['STAGED', 'DEPROVISIONED'].includes(user.status)
              ? 'activate'
              : user.status === 'PROVISIONED' || user.status === 'RECOVERY'
                ? 'reactivate'
                : '';
        if (!operation)
          throw new BadRequestException('Okta user state requires administrator intervention');
      }
      await this.send(
        session,
        {
          path: `users/${id}/lifecycle/${operation}${['activate', 'reactivate'].includes(operation) ? '?sendEmail=true' : ''}`,
          method: 'POST',
        },
        command,
      );
      return null;
    }
    if (action === 'delete') {
      const current = await session.request(
        { path: `users/${id}`, method: 'GET' },
        { missingOkay: true },
      );
      if (current.status === 404) return null;
      if (responseObject(current.body).status !== 'DEPROVISIONED') {
        await this.send(
          session,
          { path: `users/${id}/lifecycle/deactivate?sendEmail=false`, method: 'POST' },
          command,
        );
        const state = responseObject(
          (await session.request({ path: `users/${id}`, method: 'GET' })).body,
        );
        if (state.status !== 'DEPROVISIONED')
          throw new BadGatewayException(
            'Okta deactivation is still pending; retry deletion after it completes',
          );
      }
      await this.send(session, { path: `users/${id}`, method: 'DELETE' }, command, true);
      return null;
    }
    const input = selectAttributes(command.attributes, [
      'login',
      'profile',
      'credentials',
      'type',
      'groupIds',
    ]);
    const profile = { ...responseObject(input.profile ?? {}) };
    if (input.login !== undefined) profile.login = input.login;
    if (
      action === 'create' &&
      (!profile.login || !profile.email || !profile.firstName || !profile.lastName)
    )
      throw new BadRequestException(
        'Okta creation requires login and profile email, firstName and lastName',
      );
    const response = await this.send(
      session,
      {
        path: action === 'create' ? 'users?activate=true' : `users/${id}`,
        method: 'POST',
        body: { ...input, login: undefined, profile },
      },
      command,
    );
    if (action !== 'create') return null;
    const result = responseObject(response.body);
    encodedId(result.id);
    return { id: result.id, profile: result.profile, status: result.status };
  }
}
