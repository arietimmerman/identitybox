import { workspacePath } from '../config/workspace-paths';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function errorLogPath() {
  return process.env.API_ERROR_LOG_FILE || workspacePath('logs/api-errors.log');
}

export function logError(error: unknown, context: Record<string, unknown> = {}) {
  // Do not serialize error objects: database errors can contain query parameters.
  const record = JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'error',
    ...context,
    name: error instanceof Error ? error.name : 'UnknownError',
    message: error instanceof Error ? error.message : 'Non-Error exception thrown',
    stack: error instanceof Error ? error.stack : undefined,
  });
  console.error(record);
  try {
    const path = errorLogPath();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(path, record + '\n', { mode: 0o600 });
  } catch (loggingError) {
    console.error('Could not write API error log:', loggingError);
  }
}
