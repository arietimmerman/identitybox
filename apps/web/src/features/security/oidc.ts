import type { Transport } from '../../../../api/src/contracts/api-client';

export type LoginProvider = { id: string; name: string; linked?: boolean };
type Flow = {
  provider: string;
  state: string;
  browserSecret: string;
  linking: boolean;
  createdAt: number;
};
const key = (tenant: string) => `identitybox.oidc.${tenant}`;

export async function startOidc(
  request: Transport,
  tenant: string,
  provider: string,
  linking = false,
) {
  const result = await request<{ authorizationUrl: string; state: string; browserSecret: string }>(
    `auth/oidc/${provider}/${linking ? 'link' : 'start'}`,
    {},
  );
  sessionStorage.setItem(
    key(tenant),
    JSON.stringify({
      provider,
      state: result.state,
      browserSecret: result.browserSecret,
      linking,
      createdAt: Date.now(),
    } satisfies Flow),
  );
  location.assign(result.authorizationUrl);
}

export async function completeOidc(request: Transport, tenant: string) {
  const params = new URLSearchParams(location.search);
  const stored = sessionStorage.getItem(key(tenant));
  sessionStorage.removeItem(key(tenant));
  history.replaceState(null, '', `/${tenant}/login`);
  if (!stored) throw new Error('Login was not started in this browser. Start again.');
  const flow = JSON.parse(stored) as Flow;
  if (params.get('state') !== flow.state || Date.now() - flow.createdAt > 10 * 60 * 1000)
    throw new Error('Login expired or the response does not match. Start again.');
  return request<{ token?: string; linked?: boolean }>(`auth/oidc/${flow.provider}/complete`, {
    state: flow.state,
    browserSecret: flow.browserSecret,
    ...(params.has('code') ? { code: params.get('code') } : {}),
    ...(params.has('error') ? { error: params.get('error') } : {}),
    ...(params.has('iss') ? { iss: params.get('iss') } : {}),
  });
}
