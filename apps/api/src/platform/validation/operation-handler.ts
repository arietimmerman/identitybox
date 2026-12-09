import type { z } from 'zod';
import type { Operation } from '../../contracts/operation';

export type ActorContext = { tenant: string; actor: string };
/** Explicit dependency and arguments; no Nest parameter metadata or request objects in handlers. */
export function operationHandler<S, C extends Operation>(
  service: new (...args: any[]) => S,
  contract: C,
  execute: (
    service: S,
    context: ActorContext,
    input: {
      params: z.output<C['params']>;
      query: z.output<C['query']>;
      body: z.output<C['body']>;
    },
  ) => unknown,
) {
  return { service, contract, execute };
}
