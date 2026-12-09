import { workflowOperationDocs } from '../../contracts/workflow-guidance';
import { z } from 'zod';
import { AuthGuard } from '../../modules/authentication/auth.guard';
import { TenantAdminGuard } from '../../modules/authentication/tenant-admin.guard';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { ModuleRef } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { AuthRequest } from '../../modules/authentication/auth.context';
import { domainOperationHandlers, explicitOperations } from './domain-operations.registry';
import { dtoSchema } from './schema';
const object = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export type Binding = {
  name: string;
  method: string;
  path: string;
  handler: string;
  controller: any;
  parameters: string[];
  inputSchema: Record<string, unknown>;
  querySchema: Record<string, unknown>;
  operation?: (typeof explicitOperations)[number];
};

@Injectable()
export class DomainInvoker {
  readonly bindings: Binding[] = [];
  private readonly validation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  constructor(private readonly modules: ModuleRef) {
    for (const controller of domainOperationHandlers) {
      const prefix = Reflect.getMetadata(PATH_METADATA, controller);
      for (const handler of Object.getOwnPropertyNames(controller.prototype)) {
        const fn = (controller.prototype as any)[handler],
          method = Reflect.getMetadata(METHOD_METADATA, fn);
        if (method === undefined) continue;
        const path = [prefix, Reflect.getMetadata(PATH_METADATA, fn)]
          .map((p) => String(p ?? '').replace(/^\/+|\/+$/g, ''))
          .filter(Boolean)
          .join('/');
        const name = RequestMethod[method].toLowerCase() + '/' + path;
        const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, handler) ?? {};
        const body: any = Object.entries(args).find(([key]) => key.startsWith('3:'))?.[1];
        const bodyType = body
          ? (Reflect.getMetadata('design:paramtypes', controller.prototype, handler) ?? [])[
              body.index
            ]
          : undefined;
        const queryProperties: Record<string, unknown> = {};
        let querySchema: Record<string, unknown> = {
          type: 'object',
          properties: queryProperties,
          additionalProperties: false,
        };
        for (const [key, entry] of Object.entries(args) as [string, any][]) {
          if (!key.startsWith('4:')) continue;
          const type = (Reflect.getMetadata('design:paramtypes', controller.prototype, handler) ??
            [])[entry.index];
          if (entry.data) queryProperties[entry.data] = { type: 'string' };
          else querySchema = dtoSchema(type);
        }
        this.bindings.push({
          name,
          method: RequestMethod[method],
          path,
          handler,
          controller,
          parameters: [...path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]),
          inputSchema: dtoSchema(bodyType),
          querySchema,
        });
      }
    }
    for (const operation of explicitOperations) {
      const { contract } = operation;
      this.bindings.push({
        name: contract.method.toLowerCase() + '/' + contract.path,
        method: contract.method,
        path: contract.path,
        handler: 'execute',
        controller: operation.service,
        parameters: [...contract.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]),
        inputSchema:
          contract.body instanceof z.ZodUndefined
            ? {}
            : z.toJSONSchema(contract.body, { io: 'input' }),
        querySchema: z.toJSONSchema(contract.query, { io: 'input' }),
        operation,
      });
    }
    this.bindings.sort(
      (a, b) => a.parameters.length - b.parameters.length || b.path.length - a.path.length,
    );
  }
  publicBindings() {
    return this.bindings.map(({ controller, operation, ...binding }) => {
      const guards = operation
        ? [TenantAdminGuard]
        : [
            ...(Reflect.getMetadata(GUARDS_METADATA, controller) ?? []),
            ...(Reflect.getMetadata(GUARDS_METADATA, controller.prototype[binding.handler]) ?? []),
          ];
      return {
        ...binding,
        ...workflowOperationDocs[binding.name],
        permissionHint:
          operation || guards.includes(TenantAdminGuard)
            ? 'Tenant administrator required; additional domain checks may apply.'
            : 'Authenticated user; object scope, ownership and assigned-work checks apply at execution.',
      };
    });
  }
  async authorize(binding: Binding, request: AuthRequest) {
    const fn = binding.controller.prototype[binding.handler];
    const context = new ExecutionContextHost([request], binding.controller, fn);
    context.setType('http');
    const guards = binding.operation
      ? [AuthGuard, TenantAdminGuard]
      : [
          ...(Reflect.getMetadata(GUARDS_METADATA, binding.controller) ?? []),
          ...(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []),
        ];
    for (const guard of guards) {
      const value =
        typeof guard === 'function' ? this.modules.get(guard, { strict: false }) : guard;
      if (!(await value.canActivate(context))) throw new ForbiddenException();
    }
  }
  async invoke(
    binding: Binding,
    request: AuthRequest,
    parameters: Record<string, string>,
    query: Record<string, unknown>,
    body: unknown,
  ) {
    if (!object(parameters) || !object(query))
      throw new BadRequestException('Invalid operation arguments');
    for (const key of binding.parameters)
      if (typeof parameters[key] !== 'string' || !parameters[key])
        throw new BadRequestException(`${key} is required`);
    for (const key of Object.keys(parameters))
      if (!binding.parameters.includes(key))
        throw new BadRequestException(`Unknown parameter ${key}`);
    await this.authorize(binding, request);
    if (binding.operation) {
      const { contract, execute, service } = binding.operation;
      return (execute as Function)(
        this.modules.get(service, { strict: false }),
        {
          tenant: String(request.headers['x-tenant-id']),
          actor: request.userId!,
        },
        {
          params: contract.params.parse(parameters),
          query: contract.query.parse(query),
          body: contract.body.parse(body),
        },
      );
    }
    const instance = this.modules.get(binding.controller, { strict: false }),
      fn = binding.controller.prototype[binding.handler];
    const context = new ExecutionContextHost([request], binding.controller, fn);
    context.setType('http');
    const metadata =
      Reflect.getMetadata(ROUTE_ARGS_METADATA, binding.controller, binding.handler) ?? {};
    const types =
      Reflect.getMetadata('design:paramtypes', binding.controller.prototype, binding.handler) ?? [];
    const args: any[] = [];
    for (const [key, entry] of Object.entries(metadata) as [string, any][]) {
      const type = Number(key.split(':')[0]);
      let value: any,
        kind: 'body' | 'query' | 'param' | 'custom' = 'custom';
      if (key.includes('__customRouteArgs__')) value = await entry.factory(entry.data, context);
      else if (type === 0) value = request;
      else if (type === 3) {
        value = entry.data ? (object(body) ? body[entry.data] : undefined) : body;
        kind = 'body';
      } else if (type === 4) {
        value = entry.data ? query[entry.data] : query;
        kind = 'query';
      } else if (type === 5) {
        value = entry.data ? parameters[entry.data] : parameters;
        kind = 'param';
      } else throw new Error(`Unsupported domain parameter type ${key}`);
      const argument = { type: kind, metatype: types[entry.index], data: entry.data };
      if (kind !== 'custom') value = await this.validation.transform(value, argument);
      for (const pipe of entry.pipes ?? []) {
        const instance = typeof pipe === 'function' ? new pipe() : pipe;
        value = await instance.transform(value, argument);
      }
      args[entry.index] = value;
    }
    return instance[binding.handler](...args);
  }
}
