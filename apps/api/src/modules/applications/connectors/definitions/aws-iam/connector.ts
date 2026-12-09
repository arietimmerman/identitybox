import {
  AddUserToGroupCommand,
  GetGroupCommand,
  IAMClient,
  ListGroupsCommand,
  ListUsersCommand,
  RemoveUserFromGroupCommand,
} from '@aws-sdk/client-iam';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { Readable } from 'node:stream';
import type { ConnectorContext, ProvisionCommand } from '../../basic.connector';
import type { InventoryBatch } from '../../connector.types';
import { remoteRequest } from '../../remote-http';
import { groupBatch, memberBatch, userBatch } from '../administrative-utils';
import {
  ApiConnector,
  credentialObject,
  encodedId,
  responseObject,
  type ApiSession,
} from '../api-connector';
import { providerEndpoint, requiredText } from '../directory-api';
import { nextPage, rows } from '../http-source';
import type { SettingsConfig } from '../types';
import { manifest } from './manifest';
export class AwsIamConnector extends ApiConnector {
  static validateSettings(c: SettingsConfig) {
    providerEndpoint(c.settings.baseUrl, /^iam\.amazonaws\.com$/, /^\/?$/);
    if (!/^\d{12}$/.test(c.settings.accountId))
      throw new BadRequestException('Enter the AWS account ID');
  }
  constructor(c: SettingsConfig, ctx: ConnectorContext) {
    AwsIamConnector.validateSettings(c);
    super(manifest, c, ctx, c.settings.baseUrl);
  }

  protected override async authentication() {
    return {};
  }
  private client(beforeSend?: () => Promise<void>) {
    const k = credentialObject(this.context.secret);
    return new IAMClient({
      region: 'us-east-1',
      maxAttempts: 1,
      credentials: {
        accessKeyId: requiredText(k.accessKeyId),
        secretAccessKey: requiredText(k.secretAccessKey),
        ...(k.sessionToken ? { sessionToken: requiredText(k.sessionToken) } : {}),
      },
      requestHandler: {
        handle: async (request: any) => {
          if (request.hostname !== 'iam.amazonaws.com' || request.protocol !== 'https:')
            throw new BadRequestException('Unexpected IAM destination');
          const headers = { ...request.headers };
          delete headers.host;
          delete headers['content-length'];
          const transport: typeof fetch = async (input, init) =>
            this.transport(input, {
              ...init,
              headers: { ...Object.fromEntries(new Headers(init?.headers)), ...headers },
            });
          const r = await remoteRequest(
            { baseUrl: 'https://iam.amazonaws.com', auth: 'none' },
            '',
            {
              path: '.',
              method: request.method,
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: request.body,
            },
            transport,
            undefined,
            beforeSend,
          );
          if (typeof r.body !== 'string') throw new BadGatewayException('Invalid IAM XML response');
          return {
            response: {
              statusCode: r.status,
              headers: r.headers,
              body: Readable.from([Buffer.from(r.body)]),
            },
          };
        },
      },
    });
  }
  private scope(arn: unknown) {
    if (typeof arn !== 'string' || !arn.startsWith(`arn:aws:iam::${this.settings.accountId}:`))
      throw new BadGatewayException('IAM credential account mismatch');
  }
  private async call(client: IAMClient, command: any): Promise<any> {
    try {
      return await client.send(command);
    } catch {
      throw new BadGatewayException(
        'IAM request failed; verify account, permissions and credentials',
      );
    }
  }
  private async *users(client: IAMClient, sample = false) {
    let marker: string | undefined;
    const seen = new Set<string>();
    do {
      const d = await this.call(client, new ListUsersCommand({ MaxItems: 100, Marker: marker }));
      for (const u of rows(d.Users)) {
        this.scope(u.Arn);
        yield u;
      }
      if (sample) return;
      if (typeof d.IsTruncated !== 'boolean')
        throw new BadGatewayException('IAM omitted pagination state');
      marker = d.IsTruncated ? nextPage(d.Marker, seen) : undefined;
      if (d.IsTruncated && !marker) throw new BadGatewayException('Incomplete IAM users');
    } while (marker);
  }
  private async *groups(client: IAMClient) {
    let marker: string | undefined;
    const seen = new Set<string>();
    do {
      const d = await this.call(client, new ListGroupsCommand({ MaxItems: 100, Marker: marker }));
      for (const g of rows(d.Groups)) {
        this.scope(g.Arn);
        yield g;
      }
      if (typeof d.IsTruncated !== 'boolean')
        throw new BadGatewayException('IAM omitted pagination state');
      marker = d.IsTruncated ? nextPage(d.Marker, seen) : undefined;
      if (d.IsTruncated && !marker) throw new BadGatewayException('Incomplete IAM groups');
    } while (marker);
  }
  private async *members(client: IAMClient, name: string) {
    let marker: string | undefined;
    const seen = new Set<string>();
    do {
      const d = await this.call(
        client,
        new GetGroupCommand({ GroupName: name, MaxItems: 100, Marker: marker }),
      );
      this.scope(responseObject(d.Group).Arn);
      for (const u of rows(d.Users)) {
        this.scope(u.Arn);
        yield u;
      }
      if (typeof d.IsTruncated !== 'boolean')
        throw new BadGatewayException('IAM omitted pagination state');
      marker = d.IsTruncated ? nextPage(d.Marker, seen) : undefined;
      if (d.IsTruncated && !marker) throw new BadGatewayException('Incomplete IAM members');
    } while (marker);
  }
  protected async *read(sample: boolean, _s: ApiSession): AsyncGenerator<InventoryBatch> {
    const client = this.client();
    try {
      for await (const u of this.users(client, sample)) yield userBatch(u, u.UserId, u.UserName);
      if (!sample)
        for await (const g of this.groups(client)) {
          yield groupBatch(g, g.GroupId, g.GroupName);
          for await (const u of this.members(client, requiredText(g.GroupName)))
            yield memberBatch(u.UserId, g.GroupId);
        }
    } finally {
      client.destroy();
    }
  }
  override get canReadMembership() {
    return true;
  }
  override async readMembership(user: string, group: string) {
    encodedId(user);
    encodedId(group);
    const client = this.client();
    try {
      for await (const g of this.groups(client))
        if (g.GroupId === group) {
          for await (const u of this.members(client, requiredText(g.GroupName)))
            if (u.UserId === user) return true;
          return false;
        }
      return false;
    } finally {
      client.destroy();
    }
  }
  protected async write(c: ProvisionCommand, _s: ApiSession) {
    const client = this.client();
    let user: string | undefined, group: string | undefined;
    try {
      for await (const u of this.users(client))
        if (u.UserId === c.externalId) user = requiredText(u.UserName);
      for await (const g of this.groups(client))
        if (g.GroupId === c.entitlementId) group = requiredText(g.GroupName);
    } finally {
      client.destroy();
    }
    if (!user || !group)
      throw new BadRequestException('IAM user or group is outside the configured account');
    const writer = this.client(c.beforeSend);
    try {
      await this.call(
        writer,
        c.action === 'assign'
          ? new AddUserToGroupCommand({ UserName: user, GroupName: group })
          : new RemoveUserFromGroupCommand({ UserName: user, GroupName: group }),
      );
      return null;
    } finally {
      writer.destroy();
    }
  }
}
