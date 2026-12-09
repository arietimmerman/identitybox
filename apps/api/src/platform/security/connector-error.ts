import { HttpException } from '@nestjs/common';

/** Opt-in safe diagnostics assembled by trusted connector implementations, never raw provider bodies. */
export abstract class ConnectorConnectionError extends HttpException {
  protected constructor(
    readonly detail: Record<string, unknown>,
    status: number,
  ) {
    super(detail, status);
  }
}
