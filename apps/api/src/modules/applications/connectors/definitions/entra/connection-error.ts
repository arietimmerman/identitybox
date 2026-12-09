import { ConnectorConnectionError } from '../../../../../platform/security/connector-error';

type Phase = 'authentication' | 'workload' | 'graph' | 'network';
const diagnostics = {
  authentication: {
    code: 'ENTRA_AUTHENTICATION_FAILED',
    message:
      'Microsoft Entra rejected authentication. Verify the directory/client IDs and the exact federated credential issuer, subject and audience.',
    remediation: [
      'Read the application federation setup and configure the Entra trust with an independently authorized administrator.',
      'Allow trust changes to propagate, then retry the read-only connection test. For client-secret authentication, check the configured credential.',
    ],
  },
  workload: {
    code: 'ENTRA_WORKLOAD_IDENTITY_UNAVAILABLE',
    message: 'Identitybox could not obtain a workload assertion for this connector.',
    remediation: [
      'Check workload issuer deployment readiness using connectors/entra/federation. For external aliases, check the deployment-owned tenant/application binding and rotating token file.',
    ],
  },
  graph: {
    code: 'ENTRA_GRAPH_REQUEST_FAILED',
    message:
      'Microsoft Graph denied the connector request. Verify application permissions and administrator consent for the configured operation.',
    remediation: [
      'User.Read.All supports account sampling. Other collections and writes require their own Microsoft Graph application permissions and admin consent.',
    ],
  },
  network: {
    code: 'ENTRA_CONNECTION_FAILED',
    message: 'The Microsoft connection failed or timed out.',
    remediation: [
      'Check outbound HTTPS connectivity to login.microsoftonline.com and graph.microsoft.com, then retry the read-only connection test.',
    ],
  },
} as const;

/** Only these fixed messages and bounded numeric provider codes may cross the 5xx boundary. */
export class EntraConnectionError extends ConnectorConnectionError {
  constructor(phase: Phase, upstreamStatus?: number, codes: number[] = []) {
    const detail = {
      ...diagnostics[phase],
      provider: 'entra',
      phase,
      ...(upstreamStatus &&
      Number.isInteger(upstreamStatus) &&
      upstreamStatus >= 100 &&
      upstreamStatus <= 599
        ? { upstreamStatus }
        : {}),
      ...(codes.length
        ? {
            entraErrorCodes: codes
              .filter((code) => Number.isSafeInteger(code) && code > 0 && code < 1e9)
              .slice(0, 8),
          }
        : {}),
    };
    super(detail, phase === 'workload' ? 503 : 502);
  }
}

/** Never return Microsoft's error_description: it may contain tenant data or submitted values. */
export async function entraAuthenticationFailure(
  response: Response,
): Promise<EntraConnectionError> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let codes: number[] = [];
  try {
    const reader = response.body?.getReader();
    if (reader) {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 16384) {
            await reader.cancel();
            throw new Error();
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (Array.isArray(body.error_codes)) codes = body.error_codes;
  } catch {
    /* Use fixed guidance for malformed/oversized provider errors too. */
  }
  return new EntraConnectionError('authentication', response.status, codes);
}
