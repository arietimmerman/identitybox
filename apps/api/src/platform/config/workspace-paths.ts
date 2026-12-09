import { resolve } from 'node:path';

// src/ and dist/ have the same depth; resolve independently of the launch directory.
const workspaceRoot = resolve(__dirname, '../../../../..');

export const workspacePath = (...segments: string[]) => resolve(workspaceRoot, ...segments);
