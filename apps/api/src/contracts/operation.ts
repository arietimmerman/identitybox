import { z } from 'zod';
import type { ApiRequest } from './api-client';

export type Operation<
  P extends z.ZodType = z.ZodType,
  Q extends z.ZodType = z.ZodType,
  B extends z.ZodType = z.ZodType,
> = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  permission: 'tenant-admin';
  params: P;
  query: Q;
  body: B;
};
export function defineOperation<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType>(
  operation: Operation<P, Q, B>,
) {
  return operation;
}
export type OperationInput<C extends Operation> = {
  params: z.input<C['params']>;
  query: z.input<C['query']>;
  body: z.input<C['body']>;
};
export function callOperation<T, C extends Operation>(
  request: ApiRequest,
  contract: C,
  input: OperationInput<C>,
): Promise<T> {
  const params = contract.params.parse(input.params) as Record<string, string>;
  const query = contract.query.parse(input.query) as Record<string, unknown>;
  const body = contract.body.parse(input.body);
  const path = contract.path.replace(/:([A-Za-z]+)/g, (_, key) => encodeURIComponent(params[key]));
  const search = new URLSearchParams(
    Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
  return request<T>(path + (search.size ? `?${search}` : ''), body, contract.method);
}
