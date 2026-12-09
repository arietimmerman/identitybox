/** Domain integration tests exercise the public API directly. */
export function domainFetch(input: string, options: RequestInit = {}): Promise<Response> {
  const url = new URL(input);
  url.pathname = url.pathname.startsWith('/api/auth/')
    ? url.pathname.slice(4)
    : url.pathname.replace(/^\/api\//, '/api/v1/');
  return fetch(url, options);
}
