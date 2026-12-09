import { readFileSync } from 'node:fs';
import { request as httpRequest, OutgoingHttpHeaders } from 'node:http';
import type { Request, Response, NextFunction } from 'express';

export type HostingRoute = {
  state: 'maintenance' | 'ready';
  port: number;
  release: string;
  token: string;
};
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export function routedTenant(
  path: string,
  header?: string,
  authorization?: string,
): string | undefined {
  const pathname = path.split('?')[0];
  // Manager authentication always stays in the control plane.
  if (pathname.startsWith('/auth/manager/') || pathname.startsWith('/auth/hosting/')) return;
  const match = new RegExp(
    `^/(?:tenant-pages/|mcp/|auth/oauth/|\\.well-known/oauth-protected-resource/mcp/|\\.well-known/oauth-authorization-server/auth/oauth/)(${uuid})(?:/|$)`,
    'i',
  ).exec(pathname);
  const bearer =
    pathname === '/mcp'
      ? new RegExp(`^Bearer (${uuid})\\.`, 'i').exec(authorization ?? '')?.[1]
      : undefined;
  const id = match?.[1] ?? bearer ?? header;
  if (header && id && header.toLowerCase() !== id.toLowerCase())
    throw new Error('Conflicting tenant identifiers');
  if (id && !new RegExp(`^${uuid}$`, 'i').test(id)) throw new Error('Invalid tenant identifier');
  return id?.toLowerCase();
}
export function hostingRoutes(): Record<string, HostingRoute> {
  const path = process.env.TENANT_HOSTING_ROUTES;
  if (!path) return {};
  // Atomic file replacement by the operator controller. No request controls the upstream.
  const routes = JSON.parse(readFileSync(path, 'utf8'));
  for (const [id, r] of Object.entries(routes) as [string, HostingRoute][]) {
    if (
      !new RegExp(`^${uuid}$`).test(id) ||
      !['maintenance', 'ready'].includes(r.state) ||
      !Number.isInteger(r.port) ||
      r.port < 1024 ||
      r.port > 65535 ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(r.release) ||
      !/^[A-Za-z0-9_-]{43}$/.test(r.token)
    )
      throw new Error('Invalid hosting routing configuration');
  }
  return routes;
}
export function hostingProxy(req: Request, res: Response, next: NextFunction) {
  if (
    (process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE) &&
    process.env.PRODUCT_RELEASE
  )
    res.setHeader('X-IdentityBox-Release', process.env.PRODUCT_RELEASE);
  // Never expose the internal management channel through the public API.
  if (
    req.path.startsWith('/auth/hosting/') &&
    !process.env.DEDICATED_TENANT_ID &&
    !process.env.PRODUCT_RELEASE_LINE
  ) {
    res.sendStatus(404);
    return;
  }
  if (process.env.PRODUCT_RELEASE_LINE && req.path.startsWith('/auth/manager/')) {
    res.sendStatus(404);
    return;
  }
  if (
    process.env.DEDICATED_TENANT_ID ||
    process.env.PRODUCT_RELEASE_LINE ||
    !process.env.TENANT_HOSTING_ROUTES
  )
    return next();
  let tenant: string | undefined;
  try {
    tenant = routedTenant(
      req.url,
      req.headers['x-tenant-id'] as string | undefined,
      req.headers.authorization,
    );
  } catch {
    res.status(400).json({ message: 'Conflicting or invalid tenant identifiers' });
    return;
  }
  if (!tenant) return next();
  let route: HostingRoute | undefined;
  try {
    route = hostingRoutes()[tenant];
  } catch {
    res.status(503).json({ message: 'Tenant routing is unavailable' });
    return;
  }
  if (!route) return next();
  if (route.state !== 'ready') {
    res.setHeader('Retry-After', '30');
    res.status(503).json({ message: 'Tenant deployment is under maintenance' });
    return;
  }
  const headers: OutgoingHttpHeaders = { ...req.headers, host: `127.0.0.1:${route.port}` };
  // The local gateway supplies the client address; arbitrary forwarding headers are not trusted.
  delete headers['x-hosting-token'];
  headers['x-forwarded-for'] = req.ip ?? req.socket.remoteAddress;
  const upstream = httpRequest(
    { hostname: '127.0.0.1', port: route.port, path: req.url, method: req.method, headers },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.setTimeout(120000, () => upstream.destroy(new Error('Upstream timeout')));
  upstream.on('error', () => {
    if (!res.headersSent) res.status(503).json({ message: 'Tenant instance is unavailable' });
    else res.destroy();
  });
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}
