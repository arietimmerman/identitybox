import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { ManagementApi } from '../api/api.service';

export const discoverInput = z
  .object({
    search: z.string().optional(),
    operationId: z.string().optional(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();
export const requestInput = z
  .object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    path: z.string().startsWith('/api/v1/'),
    query: z
      .record(z.string(), z.union([z.string(), z.number().finite(), z.boolean()]))
      .default({}),
    body: z.unknown().optional(),
  })
  .strict();

/** No alternate operation execution: MCP calls exactly the HTTP dispatcher. */
@Injectable()
export class McpApi {
  constructor(private readonly api: ManagementApi) {}
  discover(args: unknown) {
    return this.api.discover(discoverInput.parse(args));
  }
  async request(args: unknown, request: AuthRequest) {
    const { method, path, query, body } = requestInput.parse(args);
    return {
      status: method === 'POST' ? 201 : 200,
      body: await this.api.execute(
        method,
        path,
        Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
        body,
        request,
      ),
    };
  }
}
