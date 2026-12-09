import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { McpApi } from './mcp-api.service';

export const appResource = {
  uri: 'ui://limosa-identity/governance-v1.html',
  name: 'Limosa Identitybox governance',
  mimeType: 'text/html;profile=mcp-app',
  _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } } },
};

export function readAppHtml() {
  // Both src/interfaces/mcp (development) and dist/interfaces/mcp resolve here.
  return readFile(join(__dirname, '../../../dist/mcp-app.html'), 'utf8');
}

const offset = z.number().int().min(0).max(10000000).default(0);
const limit = z.number().int().min(1).max(100).default(25);
const queue = z.object({ search: z.string().max(200).default(''), offset }).strict();
const comment = z.string().max(2000).default('');
type Operation = { method: 'GET' | 'POST'; path: string; query?: object; body?: object };

function appTool<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  presentation: boolean,
  operation: (args: z.output<S>) => Operation,
) {
  return {
    name,
    description,
    schema,
    readOnly: presentation,
    ui: presentation ? { resourceUri: appResource.uri } : { visibility: ['app'] },
    async run(raw: unknown, api: McpApi, request: AuthRequest) {
      const args = schema.parse(raw);
      const result = await api.request(operation(args), request);
      return presentation ? { view: name, input: args, data: result.body } : result;
    },
  };
}

export const appTools = [
  appTool(
    'show_approvals',
    'Use this interactive view when the reviewer asks to see pending access approvals or work through decisions one by one. Supply a search only when the reviewer names a person or access item. The reviewer can inspect each request and approve or deny it.',
    queue,
    true,
    (query) => ({ method: 'GET', path: '/api/v1/access-requests/approval-queue', query }),
  ),
  appTool(
    'show_certifications',
    'Open assigned pending access reviews. Search by person, access, application or campaign. The reviewer can keep or revoke the displayed access.',
    queue,
    true,
    (query) => ({ method: 'GET', path: '/api/v1/certification-campaigns/reviews', query }),
  ),
  appTool(
    'show_dashboard',
    'Show administration dashboard inventory, activity and governance metrics for the last 7 or 30 days.',
    z.object({ days: z.union([z.literal(7), z.literal(30)]).default(7) }).strict(),
    true,
    (query) => ({ method: 'GET', path: '/api/v1/administration-dashboard', query }),
  ),
  appTool(
    'show_report',
    'Display a page of a saved report as a table. Find report IDs using read_api on /api/v1/reports.',
    z.object({ reportId: z.uuid(), offset, limit }).strict(),
    true,
    ({ reportId, offset, limit }) => ({
      method: 'POST',
      path: '/api/v1/reports/' + reportId + '/run',
      body: { offset, limit },
    }),
  ),
  appTool(
    'show_query_report',
    'Display a table from any supported reporting dataset without saving a report. Use read_api on /api/v1/reporting/catalog for available dataset and field keys. Example: dataset "identities", columns ["displayName", "status"], expression "true".',
    z
      .object({
        dataset: z.string().min(1),
        columns: z.array(z.string().min(1)).min(1),
        expression: z.string().default('true'),
        offset,
        limit,
      })
      .strict(),
    true,
    ({ dataset, columns, expression, offset, limit }) => ({
      method: 'POST',
      path: '/api/v1/reporting/query',
      body: {
        definition: { version: 1, dataset, columns, groups: [], measures: [], order: [] },
        expression,
        offset,
        limit,
      },
    }),
  ),
  appTool(
    'decide_approval',
    'Record the reviewer’s selected access approval decision.',
    z.object({ id: z.uuid(), decision: z.enum(['approve', 'reject']), comment }).strict(),
    false,
    ({ id, ...body }) => ({
      method: 'POST',
      path: '/api/v1/access-requests/approvals/' + id + '/decision',
      body,
    }),
  ),
  appTool(
    'decide_certification',
    'Record the reviewer’s selected certification decision for the displayed version.',
    z
      .object({
        campaignId: z.uuid(),
        id: z.uuid(),
        version: z.number().int().positive(),
        decision: z.enum(['keep', 'revoke']),
        comment,
      })
      .strict(),
    false,
    ({ campaignId, id, ...body }) => ({
      method: 'POST',
      path: '/api/v1/certification-campaigns/' + campaignId + '/items/' + id + '/decision',
      body,
    }),
  ),
];
