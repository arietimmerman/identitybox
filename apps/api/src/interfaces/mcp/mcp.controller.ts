import { All, Controller, ForbiddenException, Req, Res, UseGuards } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Response } from 'express';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { AuthGuard } from '../../modules/authentication/auth.guard';
import { McpApi } from './mcp-api.service';
import { createMcpServer } from './mcp-server';

export function validateMcpOrigin(origin: string | undefined) {
  if (origin === undefined) return; // Non-browser MCP clients normally omit Origin.
  const allowed = [
    process.env.APP_ORIGIN,
    ...(process.env.MCP_ALLOWED_ORIGINS ?? '').split(','),
    ...(process.env.NODE_ENV === 'development'
      ? ['http://localhost:5173', 'http://127.0.0.1:5173']
      : []),
  ].filter(Boolean);
  if (!allowed.includes(origin)) throw new ForbiddenException('Origin is not allowed');
}

@Controller('mcp')
@UseGuards(AuthGuard)
export class McpController {
  constructor(private readonly api: McpApi) {}

  @All(['', ':tenant'])
  async handle(@Req() request: AuthRequest, @Res() response: Response) {
    validateMcpOrigin(request.headers.origin);
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      response
        .status(405)
        .json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed' } });
      return;
    }
    const server = createMcpServer(this.api, request);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    response.on('close', () => {
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      await server.close();
      throw error;
    }
  }
}
