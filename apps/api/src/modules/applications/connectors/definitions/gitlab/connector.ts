import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import {
  ApiConnector,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { account, nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

function gitlabId(value: unknown): string {
  if (
    (typeof value !== 'string' && (typeof value !== 'number' || !Number.isSafeInteger(value))) ||
    !/^[1-9][0-9]*$/.test(String(value))
  )
    throw new BadGatewayException('Invalid GitLab resource ID');
  return String(value);
}
const userFields = [
  'email',
  'username',
  'name',
  'password',
  'reset_password',
  'skip_confirmation',
  'external',
  'projects_limit',
  'can_create_group',
  'bio',
  'location',
  'organization',
  'job_title',
  'public_email',
  'website_url',
  'note',
  'pronouns',
  'commit_email',
];
export class GitLabConnector extends ApiConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    if (!['10', '15', '20', '30', '40', '50'].includes(config.settings.accessLevel))
      throw new BadRequestException('Invalid GitLab group access level');
    super(manifest, config, context, `${config.settings.baseUrl.replace(/\/$/, '')}/api/v4`);
  }
  protected override async authentication() {
    return { 'PRIVATE-TOKEN': this.context.secret };
  }
  protected override async session() {
    const session = await super.session();
    const caller = responseObject((await session.request({ path: 'user', method: 'GET' })).body);
    if (caller.is_admin !== true)
      throw new BadRequestException(
        'Full GitLab aggregation and lifecycle require an instance administrator API token',
      );
    return session;
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'username';
  }
  override get canReadMembership() {
    return true;
  }
  private async *collection(session: ApiSession, resource: string, sample = false) {
    const seen = new Set<string>();
    let page: string | undefined = '1';
    do {
      const response = await session.request({
        path: `${resource}${resource.includes('?') ? '&' : '?'}per_page=100&page=${encodeURIComponent(page)}`,
        method: 'GET',
      });
      const pageRows = rows(response.body);
      yield* sample ? pageRows.slice(0, 100) : pageRows;
      if (sample) return;
      const next = response.headers['x-next-page'];
      if (next && !/^[1-9][0-9]*$/.test(next))
        throw new BadGatewayException('Invalid GitLab next page');
      page = nextPage(next, seen);
    } while (page);
    return;
  }
  protected async *read(sample: boolean, session: ApiSession): AsyncGenerator<InventoryBatch> {
    for await (const user of this.collection(session, 'users', sample)) {
      const { two_factor_enabled: _mfa, identities: _identities, ...attributes } = user;
      yield {
        accounts: [
          account(
            attributes,
            gitlabId(user.id),
            user.username,
            user.state === 'active'
              ? 'active'
              : [
                    'blocked',
                    'ldap_blocked',
                    'blocked_pending_approval',
                    'deactivated',
                    'banned',
                  ].includes(user.state)
                ? 'disabled'
                : 'unknown',
          ),
        ],
        authorizations: [],
        memberships: [],
      };
    }
    if (sample) return;
    for await (const group of this.collection(session, 'groups?all_available=true')) {
      const id = gitlabId(group.id);
      encodedId(id);
      yield {
        accounts: [],
        authorizations: [
          {
            externalId: id,
            name: group.full_path || group.name || id,
            kind: 'group',
            attributes: group,
          },
        ],
        memberships: [],
      };
      for await (const member of this.collection(session, `groups/${encodedId(id)}/members`))
        yield {
          accounts: [],
          authorizations: [],
          memberships: [
            { account: gitlabId(member.id), skipUnknownAccount: true, authorization: id },
          ],
        };
    }
    return;
  }
  override async findAccount(username: string) {
    if (typeof username !== 'string' || !username.trim() || username.length > 256)
      throw new BadRequestException('Invalid GitLab username');
    let found: string | null = null;
    for await (const user of this.collection(
      await this.session(),
      `users?username=${encodeURIComponent(username)}`,
    )) {
      if (found !== null) throw new BadGatewayException('GitLab account lookup is ambiguous');
      found = gitlabId(user.id);
    }
    return found;
  }
  override async readMembership(accountId: string, entitlementId: string) {
    const response = await (
      await this.session()
    ).request(
      { path: `groups/${encodedId(entitlementId)}/members/${encodedId(accountId)}`, method: 'GET' },
      { missingOkay: true },
    );
    if (response.status === 404) return false;
    if (gitlabId(responseObject(response.body).id) !== accountId)
      throw new BadGatewayException('GitLab membership account ID mismatch');
    return responseObject(response.body).access_level >= Number(this.settings.accessLevel);
  }
  protected async write(command: ProvisionCommand, session: ApiSession) {
    const { action, externalId, entitlementId } = command;
    const id = action === 'create' ? '' : encodedId(externalId);
    if (action === 'assign' || action === 'unassign') {
      const member = `groups/${encodedId(entitlementId)}/members/${id}`;
      if (action === 'unassign') {
        await this.send(session, { path: member, method: 'DELETE' }, command, true);
        return null;
      }
      const level = Number(this.settings.accessLevel);
      const current = await session.request({ path: member, method: 'GET' }, { missingOkay: true });
      if (current.status !== 404 && responseObject(current.body).access_level >= level) return null;
      await this.send(
        session,
        {
          path: current.status === 404 ? `groups/${encodedId(entitlementId)}/members` : member,
          method: current.status === 404 ? 'POST' : 'PUT',
          body: { ...(current.status === 404 ? { user_id: externalId } : {}), access_level: level },
        },
        command,
      );
      return null;
    }
    if (action === 'enable' || action === 'disable') {
      if (Object.keys(command.attributes).length)
        throw new BadRequestException(
          'GitLab status operations do not accept profile attributes; use Update account',
        );
      const user = responseObject(
        (await session.request({ path: `users/${id}`, method: 'GET' })).body,
      );
      let operation: string;
      if (action === 'disable') {
        if (user.state === 'blocked') return null;
        operation = 'block';
      } else {
        if (user.state === 'active') return null;
        operation =
          user.state === 'blocked'
            ? 'unblock'
            : user.state === 'deactivated'
              ? 'activate'
              : user.state === 'banned'
                ? 'unban'
                : '';
        if (!operation)
          throw new BadRequestException('GitLab user state requires administrator intervention');
      }
      await this.send(session, { path: `users/${id}/${operation}`, method: 'POST' }, command);
      return null;
    }
    if (action === 'delete') {
      await this.send(session, { path: `users/${id}`, method: 'DELETE' }, command, true);
      return null;
    }
    const attributes = selectAttributes(command.attributes, userFields);
    if (action === 'create') {
      if (!attributes.email || !attributes.username || !attributes.name)
        throw new BadRequestException('GitLab creation requires email, username and name');
      if (!attributes.password) attributes.reset_password = true;
    }
    const response = await this.send(
      session,
      {
        path: action === 'create' ? 'users' : `users/${id}`,
        method: action === 'create' ? 'POST' : 'PUT',
        body: attributes,
      },
      command,
    );
    if (action !== 'create') return null;
    const user = responseObject(response.body);
    const external = gitlabId(user.id);
    encodedId(external);
    return { id: external, username: user.username };
  }
}
