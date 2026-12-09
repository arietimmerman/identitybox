import { demoReadOperations } from '../../modules/tenants/demo-read-policy';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { DomainInvoker } from './domain-invoker.service';

@Injectable()
export class ManagementApi {
  constructor(private readonly invoker: DomainInvoker) {
    const routes = invoker.bindings.map((b) => `${b.method} ${b.path}`);
    if (new Set(routes).size !== routes.length) throw new Error('Duplicate API route');
  }
  discover(query: Record<string, any> = {}) {
    const offset = Number(query.offset ?? 0),
      limit = Number(query.limit ?? 50);
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200
    )
      throw new BadRequestException(
        'offset must be nonnegative and limit must be between 1 and 200',
      );
    const items = this.invoker
      .publicBindings()
      .filter(
        (b) =>
          (!query.search ||
            JSON.stringify(b).toLowerCase().includes(String(query.search).toLowerCase())) &&
          (!query.operationId || b.name === query.operationId),
      )
      .map(({ name, handler, path, ...binding }) => ({
        operationId: name,
        path: '/api/v1/' + path,
        ...binding,
      }));
    return { items: items.slice(offset, offset + limit), total: items.length, offset, limit };
  }
  async execute(
    method: string,
    path: string,
    query: Record<string, unknown>,
    body: unknown,
    request: AuthRequest,
  ) {
    if (!path.startsWith('/api/v1/') || /[?#]/.test(path))
      throw new BadRequestException('Use a discovered /api/v1/ path and separate query arguments');
    const logical = path.slice('/api/v1/'.length);
    if (method === 'GET' && logical === 'operations') return this.discover(query);
    for (const binding of this.invoker.bindings) {
      if (binding.method !== method) continue;
      const actual = logical.split('/'),
        expected = binding.path.split('/');
      if (
        actual.length !== expected.length ||
        expected.some((p, i) => !p.startsWith(':') && p !== actual[i])
      )
        continue;
      if (request.anonymousDemo && !demoReadOperations.has(`${binding.method} ${binding.path}`))
        throw new ForbiddenException({
          code: 'DEMO_FORK_REQUIRED',
          message: 'Sign in and create your own tenant to make changes.',
        });
      const parameters: Record<string, string> = {};
      try {
        expected.forEach((p, i) => {
          if (p.startsWith(':')) parameters[p.slice(1)] = decodeURIComponent(actual[i]);
        });
      } catch {
        throw new BadRequestException('Invalid path encoding');
      }
      const allowed = (binding.querySchema as any).properties;
      if (allowed && Object.keys(query).some((key) => !Object.hasOwn(allowed, key)))
        throw new BadRequestException('Unknown query parameter');
      return (await this.invoker.invoke(binding, request, parameters, query, body)) ?? null;
    }
    throw new NotFoundException('Unknown API method or path; consult GET /api/v1/operations');
  }
}
