import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import { object } from '../../configuration.validation';
import type { InventoryBatch } from '../../connector.types';
import type { HttpResult } from '../../remote-http';
import {
  ApiConnector,
  acquireToken,
  encodedId,
  responseObject,
  selectAttributes,
  type ApiSession,
} from '../api-connector';
import { account, nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';

const fields = [
  'email',
  'type',
  'first_name',
  'last_name',
  'display_name',
  'password',
  'pmi',
  'use_pmi',
  'dept',
  'vanity_name',
  'host_key',
  'employee_unique_id',
  'job_title',
  'location',
  'company',
  'phone_numbers',
  'timezone',
  'language',
  'cms_user_id',
];
export class ZoomConnector extends ApiConnector {
  constructor(config: SettingsConfig, context: ConnectorContext) {
    super(manifest, config, context, 'https://api.zoom.us/v2');
  }
  protected override async authentication() {
    const access = await acquireToken(
      'https://zoom.us/oauth/token',
      new URLSearchParams({
        grant_type: 'account_credentials',
        account_id: this.settings.accountId,
      }),
      this.context.transport,
      {
        Authorization: `Basic ${Buffer.from(`${this.settings.clientId}:${this.context.secret}`).toString('base64')}`,
      },
    );
    return { Authorization: `Bearer ${access}` };
  }
  protected override validateResponse(response: HttpResult) {
    super.validateResponse(response);
    if (object(response.body) && typeof response.body.code === 'number' && response.body.code !== 0)
      throw new BadGatewayException('Zoom returned an error response');
  }
  override get canFindAccount() {
    return true;
  }
  override get creationLookupAttribute() {
    return 'email';
  }
  override get canReadMembership() {
    return true;
  }
  private async *collection(
    session: ApiSession,
    resource: string,
    key: string,
    sample = false,
    parameters: Record<string, string> = {},
  ) {
    const seen = new Set<string>();
    let count = 0;
    let token: string | undefined, total: number | undefined;
    do {
      const query = new URLSearchParams({
        page_size: '100',
        ...parameters,
        ...(token ? { next_page_token: token } : {}),
      });
      const body = responseObject(
        (await session.request({ path: `${resource}?${query}`, method: 'GET' })).body,
      );
      const pageRows = rows(body[key]);
      count += pageRows.length;
      yield* sample ? pageRows.slice(0, 100) : pageRows;
      if (sample) return;
      if (body.total_records !== undefined) {
        if (
          !Number.isInteger(body.total_records) ||
          body.total_records < 0 ||
          (total !== undefined && total !== body.total_records)
        )
          throw new BadGatewayException('Zoom inventory changed during pagination');
        total = body.total_records;
      }
      token = nextPage(body.next_page_token, seen);
    } while (token);
    if (total !== undefined && total !== count)
      throw new BadGatewayException('Incomplete Zoom pagination');
    return;
  }
  protected async *read(sample: boolean, session: ApiSession): AsyncGenerator<InventoryBatch> {
    for (const status of ['active', 'inactive', 'pending']) {
      let sampled = false;
      for await (const row of this.collection(session, 'users', 'users', sample, { status })) {
        sampled = true;
        yield {
          accounts: [
            account(
              row,
              row.id,
              row.email,
              status === 'active' ? 'active' : status === 'inactive' ? 'disabled' : 'unknown',
            ),
          ],
          authorizations: [],
          memberships: [],
        };
      }
      if (sample && sampled) return;
    }
    if (sample) return;
    for await (const group of this.collection(session, 'groups', 'groups')) {
      encodedId(group.id);
      yield {
        accounts: [],
        authorizations: [
          { externalId: group.id, name: group.name || group.id, kind: 'group', attributes: group },
        ],
        memberships: [],
      };
      for await (const member of this.collection(
        session,
        `groups/${encodedId(group.id)}/members`,
        'members',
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
      `groups/${encodedId(entitlementId)}/members`,
      'members',
    ))
      if (member.id === accountId) return true;
    return false;
  }

  protected async write(command: ProvisionCommand, session: ApiSession) {
    const { action, externalId, entitlementId } = command;
    const id = action === 'create' ? '' : encodedId(externalId);
    if (action === 'assign' || action === 'unassign') {
      const group = `groups/${encodedId(entitlementId)}/members`;
      if (action === 'assign')
        for await (const member of this.collection(session, group, 'members'))
          if (member.id === externalId) return null;
      await this.send(
        session,
        {
          path: group + (action === 'unassign' ? `/${id}` : ''),
          method: action === 'assign' ? 'POST' : 'DELETE',
          ...(action === 'assign' ? { body: { members: [{ id: externalId }] } } : {}),
        },
        command,
        action === 'unassign',
      );
      return null;
    }
    if (action === 'enable' || action === 'disable') {
      if (Object.keys(command.attributes).length)
        throw new BadRequestException(
          'Zoom status operations do not accept profile attributes; use Update account',
        );
      await this.send(
        session,
        {
          path: `users/${id}/status`,
          method: 'PUT',
          body: { action: action === 'enable' ? 'activate' : 'deactivate' },
        },
        command,
      );
      return null;
    }
    if (action === 'delete') {
      // Account removal also works for pending invitations, which Zoom cannot permanently delete.
      await this.send(
        session,
        { path: `users/${id}?action=disassociate`, method: 'DELETE' },
        command,
        true,
      );
      return null;
    }
    const attributes = selectAttributes(command.attributes, fields);
    if (action === 'create' && (!attributes.email || !attributes.type))
      throw new BadRequestException('Zoom creation requires email and type');
    const response = await this.send(
      session,
      {
        path: action === 'create' ? 'users' : `users/${id}`,
        method: action === 'create' ? 'POST' : 'PATCH',
        body: action === 'create' ? { action: 'create', user_info: attributes } : attributes,
      },
      command,
    );
    if (action !== 'create') return null;
    const result = responseObject(response.body);
    encodedId(result.id);
    return { id: result.id, email: result.email };
  }
}
