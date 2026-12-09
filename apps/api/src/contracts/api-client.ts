export type Transport = <T>(
  url: string,
  body?: unknown,
  method?: string,
  headers?: Record<string, string>,
) => Promise<T>;

/** UI and agents use the same domain paths and native JSON, without protocol translation. */
export function createApiClient(transport: Transport) {
  return <T>(path: string, body?: unknown, method?: string): Promise<T> => {
    if (path.startsWith('/') || path.includes('..') || /^[a-z]+:/i.test(path))
      throw new Error('Expected a relative API path');
    return transport<T>(
      (path.startsWith('auth/') ? '/' : '/api/v1/') + path,
      body,
      method ?? (body === undefined ? 'GET' : 'POST'),
    );
  };
}

export type ApiRequest = <T>(path: string, body?: unknown, method?: string) => Promise<T>;
export type Page<T> = { items: T[]; total: number; offset: number; limit: number };
