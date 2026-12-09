import { ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { z } from 'zod';
import { DomainInvoker } from './domain-invoker.service';

const words = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ');
const json = (schema: unknown) => ({ 'application/json': { schema } });
const errors: Record<string, string> = {
  '400': 'Invalid body, query, identifier or domain input. Unknown DTO fields are rejected.',
  '401': 'Missing, invalid or expired authentication.',
  '403': 'Insufficient permissions, object scope or assigned-work access.',
  '404': 'The route or requested resource does not exist.',
  '409': 'Stale version or relationship conflict. Read current state before retrying.',
  '500': 'Unexpected server error. Use X-Request-Id when reporting the failure.',
};

/** Builds from the dispatch registry without resolving services or accessing tenant data. */
export function createOpenApiDocument(invoker: DomainInvoker) {
  const paths: Record<string, any> = {};
  const tags = new Set<string>();
  const errorResponses = Object.fromEntries(
    Object.entries(errors).map(([status, description]) => [
      status,
      {
        description,
        content: json({ $ref: '#/components/schemas/Error' }),
        ...(status === '500'
          ? {
              headers: {
                'X-Request-Id': {
                  description: 'Identifier used to locate the server error log entry.',
                  schema: { type: 'string' },
                },
              },
            }
          : {}),
      },
    ]),
  );
  const documentation = new Map(invoker.publicBindings().map((b) => [b.name, b]));
  for (const binding of [...invoker.bindings].sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
  )) {
    const path = '/api/v1/' + binding.path.replace(/:([A-Za-z]+)/g, '{$1}');
    const tag = binding.path.split('/')[0];
    tags.add(tag);
    const args =
      Reflect.getMetadata(ROUTE_ARGS_METADATA, binding.controller, binding.handler) ?? {};
    const explicitParams: any = binding.operation
      ? z.toJSONSchema(binding.operation.contract.params, { io: 'input' })
      : undefined;
    const query: any = binding.querySchema;
    const parameters: any[] = [{ $ref: '#/components/parameters/TenantId' }];
    for (const name of binding.parameters) {
      const param: any = Object.entries(args).find(
        ([key, entry]: [string, any]) => key.startsWith('5:') && entry.data === name,
      )?.[1];
      const uuid = param?.pipes?.some(
        (pipe: any) => pipe === ParseUUIDPipe || pipe instanceof ParseUUIDPipe,
      );
      parameters.push({
        name,
        in: 'path',
        required: true,
        description: `${words(name)} identifying the resource in this tenant.`,
        schema: explicitParams?.properties?.[name] ?? {
          type: 'string',
          ...(uuid ? { format: 'uuid' } : {}),
        },
      });
    }
    for (const [name, schema] of Object.entries(query.properties ?? {})) {
      parameters.push({
        name,
        in: 'query',
        required: (query.required ?? []).includes(name),
        description:
          (schema as any).description ??
          (
            {
              search: 'Server-side search text; matching rules depend on the resource.',
              offset: 'Zero-based pagination offset.',
              limit: 'Maximum results to return; bounds and defaults are resource-specific.',
              version: 'Resource version used for optimistic concurrency.',
            } as Record<string, string>
          )[name] ??
          `${words(name)} query value.`,
        schema,
      });
    }
    const hasBody = binding.operation
      ? !['GET', 'DELETE'].includes(binding.method) &&
        !(binding.operation.contract.body instanceof z.ZodUndefined)
      : Object.keys(args).some((key) => key.startsWith('3:'));
    const action =
      binding.handler === 'execute'
        ? (
            { GET: 'Read', POST: 'Create or execute', PUT: 'Update', DELETE: 'Delete' } as Record<
              string,
              string
            >
          )[binding.method]
        : words(binding.handler);
    const operation: any = {
      operationId: binding.name,
      tags: [tag],
      summary: `${action}: ${words(binding.path)}`,
      description: [
        documentation.get(binding.name)?.permissionHint,
        documentation.get(binding.name)?.description,
        'Returns native domain JSON. Response shapes are not declared in the route registry and are intentionally unspecified here; results may be objects, arrays, scalars or null. A successful job submission does not mean execution is complete; follow returned identifiers through task/history operations.',
      ]
        .filter(Boolean)
        .join('\n\n'),
      parameters,
      responses: {
        [binding.method === 'POST' ? '201' : '200']: {
          description:
            'Successful operation. Native domain JSON; asynchronous work may still be pending.',
          content: json({}),
        },
        ...errorResponses,
      },
    };
    if (hasBody)
      operation.requestBody = {
        required: binding.operation
          ? !binding.operation.contract.body.safeParse(undefined).success
          : true,
        description:
          'Native JSON input. Supply the latest version when required. Nested configuration follows domain validation; undeclared constraints may also apply.',
        content: {
          'application/json': {
            schema: binding.inputSchema,
            ...(documentation.get(binding.name)?.examples
              ? { examples: documentation.get(binding.name)!.examples }
              : {}),
          },
        },
      };
    paths[path] ??= {};
    if (paths[path][binding.method.toLowerCase()])
      throw new Error(`Duplicate OpenAPI route: ${path}`);
    paths[path][binding.method.toLowerCase()] = operation;
  }
  paths['/api/v1/operations'] = {
    get: {
      operationId: 'get/operations',
      tags: ['discovery'],
      summary: 'Search the operation catalog',
      description:
        'Discover method/path contracts and permission hints. Discovery is not an access grant.',
      parameters: [
        { $ref: '#/components/parameters/TenantId' },
        ...Object.entries({
          search: { type: 'string' },
          operationId: { type: 'string' },
          offset: { type: 'integer', minimum: 0, default: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        }).map(([name, schema]) => ({ name, in: 'query', schema })),
      ],
      responses: {
        '200': {
          description: 'A page of operation definitions.',
          content: json({
            type: 'object',
            required: ['items', 'total', 'offset', 'limit'],
            properties: {
              items: { type: 'array', items: { type: 'object', additionalProperties: true } },
              total: { type: 'integer' },
              offset: { type: 'integer' },
              limit: { type: 'integer' },
            },
          }),
        },
        ...errorResponses,
      },
    },
  };
  return {
    openapi: '3.1.1',
    info: {
      title: 'Identitybox Management API',
      version: '1',
      description: [
        'Tenant-scoped identity governance API. Generated from the same route definitions, DTO validation metadata and Zod contracts used by HTTP and MCP execution.',
        'Authentication: send Authorization: Bearer <access_token> and X-Tenant-Id: <tenant UUID>. For service integrations, exchange provisioned OAuth client credentials at POST /auth/oauth/{tenantId}/token with grant_type=client_credentials, client_id and client_secret. Access tokens are opaque; permissions come from provisioned Identitybox entitlements, not OAuth scopes. The authentication endpoints and MCP protocol are outside this management specification.',
        'Pagination: use server-side search, offset and limit where available. Defaults, bounds and response envelopes vary by operation. Never assume an unpaginated response contains the entire directory.',
        'Concurrency: send the latest version when the write schema requires it; on 409 read and reconcile. PUT uses the domain update schema. There are no generic ETags, automatic write retries or idempotency guarantees.',
        'Execution: intended access, approvals, observed memberships and actual provisioning outcomes are distinct. Job submission is not completion. Customer JavaScript runs through the isolated runtime.',
        'Schema coverage: request fields and constraints reflect available runtime metadata. Some nested configuration and manually validated query values have additional domain rules. Success response schemas are unspecified until explicit response contracts exist. This document contains no tenant records or credentials.',
      ].join('\n\n'),
    },
    servers: [
      {
        url: '/',
        description:
          'The origin serving this API (use your deployment origin for offline imports).',
      },
    ],
    security: [{ bearerAuth: [] }],
    tags: [...tags, 'discovery']
      .sort()
      .map((name) => ({ name, description: `${words(name)} operations.` })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Opaque Identitybox access token. Tenant and object permissions are checked on every request.',
        },
      },
      parameters: {
        TenantId: {
          name: 'X-Tenant-Id',
          in: 'header',
          required: true,
          description: 'Tenant UUID associated with the access token.',
          schema: { type: 'string', format: 'uuid' },
        },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            statusCode: { type: 'integer' },
            message: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
            error: { type: 'string' },
            code: { type: 'string' },
          },
          additionalProperties: true,
        },
      },
    },
  };
}
