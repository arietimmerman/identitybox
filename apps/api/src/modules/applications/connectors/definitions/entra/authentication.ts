import { ForbiddenException } from '@nestjs/common';
import { EntraConnectionError, entraAuthenticationFailure } from './connection-error';
import { workloadAssertion } from './workload-identity';
import type { WebServicesConfig } from '../../remote-config';
import type { ConnectorContext } from '../../basic.connector';

/** Called only after the shared runtime validates the resource/token destination. */
export function entraRequest(config: WebServicesConfig) {
  return async (
    value: string,
    init: RequestInit,
    send: typeof fetch,
    context: ConnectorContext,
  ): Promise<Response> => {
    const url = new URL(value);
    const oauth = config.oauth2;
    const workloadIdentity =
      config.protocol?.type === 'entra' ? config.protocol.workloadIdentity : undefined;
    if (oauth && url.href === new URL(oauth.tokenUrl).href && workloadIdentity) {
      const resolveAssertion = () =>
        workloadAssertion(
          context.tenant,
          workloadIdentity,
          new URL(oauth.tokenUrl).pathname.split('/')[1],
          oauth.clientId,
        );
      // Signing must run inside the trusted database-loaded tenant context. Connector IO
      // often runs after its inventory/configuration transaction has already ended.
      let assertion: string;
      try {
        assertion = context.database
          ? await context.database(async () => resolveAssertion())
          : await resolveAssertion();
      } catch (error) {
        if (error instanceof ForbiddenException) throw error;
        throw new EntraConnectionError('workload');
      }
      const body = new URLSearchParams({
        client_id: oauth.clientId,
        scope: oauth.scope,
        grant_type: 'client_credentials',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
      });
      init = { ...init, body };
    }
    let response: Response;
    try {
      response = await send(url.href, init);
    } catch {
      throw new EntraConnectionError('network');
    }
    if (
      oauth &&
      url.href === new URL(oauth.tokenUrl).href &&
      !response.ok &&
      ![429, 503, 504].includes(response.status)
    )
      throw await entraAuthenticationFailure(response);
    if ([401, 403].includes(response.status)) {
      await response.body?.cancel();
      throw new EntraConnectionError('graph', response.status);
    }
    return response;
  };
}
