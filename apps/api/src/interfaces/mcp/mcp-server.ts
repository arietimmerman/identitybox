import { appResource, appTools, readAppHtml } from './mcp-apps';
import { mcpInstructions, workflows } from './mcp-guidance';
import { classifyApiError } from '../http/api-error';
import { HttpException } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  McpError,
  ErrorCode,
} from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { logError } from '../../platform/observability/error-logging';
import { discoverInput, McpApi, requestInput } from './mcp-api.service';
import { oauthOrigin } from '../../modules/authentication/oauth-metadata';

const workflowInput = z
  .object({
    task: z.enum(
      Object.keys(workflows) as [keyof typeof workflows, ...Array<keyof typeof workflows>],
    ),
  })
  .strict();

export function createMcpServer(api: McpApi, request: AuthRequest) {
  // Keep the session-token endpoint usable without OAuth configuration.
  const origin =
    process.env.APP_ORIGIN || process.env.NODE_ENV === 'development' ? oauthOrigin() : undefined;
  const server = new Server(
    {
      name: 'identitybox',
      title: 'Identitybox',
      version: '1.0.0',
      ...(origin && {
        websiteUrl: origin,
        icons: [
          {
            src: `${origin}/brand/identitybox.svg`,
            mimeType: 'image/svg+xml',
            sizes: ['any'],
          },
        ],
      }),
    },
    {
      capabilities: { tools: {}, resources: {} },
      instructions: mcpInstructions,
    },
  );
  const tools = [
    {
      name: 'get_my_context',
      description:
        'Read your authenticated user, governed identity, tenant and current platform permissions. Start here. Work-item eligibility is checked separately on each request.',
      schema: z.object({}).strict(),
      readOnly: true,
    },
    {
      name: 'workflow_guide',
      description:
        'Get practical steps and API discovery searches for common administrative and end-user workflows. Use configure-access-workflows for forms, answer variables, typed conditions and simulation examples. This guide does not execute changes.',
      schema: workflowInput,
      readOnly: true,
    },
    {
      name: 'read_api',
      description:
        'Read a discovered /api/v1/ path with optional scalar query parameters. Read-only GET counterpart of api_request, sharing the exact same permission checks.',
      schema: requestInput.omit({ method: true, body: true }),
      readOnly: true,
    },
    {
      name: 'discover_api',
      description:
        'Search the canonical API catalog. Use operationId for a specific operation. Returns methods, paths, path parameters, inputSchema and querySchema, plus operation descriptions and request examples where available. Workflow schemas describe form-variable syntax and supported fields. Discovery does not grant permission.',
      schema: discoverInput,
      readOnly: true,
    },
    {
      name: 'api_request',
      description:
        'Execute the same method and /api/v1/ path as the UI. Use native JSON body and separate scalar query parameters. Authentication and tenant are fixed by the connection. Supply version in update bodies where required; conflicts require a fresh read. Returns status and native JSON body. Never retries writes.',
      schema: requestInput,
      readOnly: false,
    },
    ...appTools,
  ];
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [appResource] }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    if (params.uri !== appResource.uri)
      throw new McpError(ErrorCode.InvalidParams, 'Unknown resource');
    const { uri, mimeType, _meta } = appResource;
    return { contents: [{ uri, mimeType, _meta, text: await readAppHtml() }] };
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.schema, { io: 'input' }) as any,
      _meta: { ui: 'ui' in tool ? tool.ui : { visibility: ['model'] } },
      annotations: {
        readOnlyHint: tool.readOnly,
        destructiveHint: !tool.readOnly,
        idempotentHint: tool.readOnly,
        openWorldHint: !tool.readOnly,
      },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      let result: unknown;
      if (params.name === 'get_my_context') {
        z.object({})
          .strict()
          .parse(params.arguments ?? {});
        result = await api.request({ method: 'GET', path: '/api/v1/tenant/me' }, request);
      } else if (params.name === 'workflow_guide') {
        const input = workflowInput.parse(params.arguments ?? {});
        result = workflows[input.task];
      } else if (params.name === 'read_api') {
        const input = requestInput.omit({ method: true, body: true }).parse(params.arguments ?? {});
        result = await api.request({ ...input, method: 'GET' }, request);
      } else if (params.name === 'discover_api') result = api.discover(params.arguments ?? {});
      else if (params.name === 'api_request')
        result = await api.request(params.arguments ?? {}, request);
      else {
        const tool = appTools.find((tool) => tool.name === params.name);
        if (!tool) throw new HttpException('Unknown tool', 404);
        result = await tool.run(params.arguments ?? {}, api, request);
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result as Record<string, unknown>,
      };
    } catch (error) {
      const { status, detail } = classifyApiError(error);
      const requestId = status >= 500 ? randomUUID() : undefined;
      if (requestId)
        logError(error, {
          event: 'http.error',
          method: 'POST',
          route: '/mcp',
          status,
          requestId,
          userId: request.userId,
          tool: params.name,
        });
      const result = { status, detail, ...(requestId ? { requestId } : {}) };
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
      };
    }
  });
  return server;
}
