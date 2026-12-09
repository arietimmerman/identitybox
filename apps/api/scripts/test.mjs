import { readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
function testFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? testFiles(path) : entry.name.endsWith('.test.ts') ? [path] : [];
  });
}
const full = process.env.IDENTITYBOX_TEST_FULL === '1';
const selected = process.argv.slice(2);
const files = selected.length ? selected : testFiles(join(root, 'test')).sort();
const temporary = mkdtempSync(join(tmpdir(), 'identitybox-test-'));
const env = {
  ...process.env,
  IDENTITYBOX_TEST_CACHE: join(
    tmpdir(),
    'identitybox-test-cache-' + createHash('sha256').update(root).digest('hex').slice(0, 12),
  ),
  IDENTITYBOX_TEST_INDEX: join(temporary, 'index.json'),
};
const compiled = spawnSync(
  process.execPath,
  ['--max-old-space-size=1536', 'scripts/test-compile.cjs'],
  { cwd: root, env, stdio: 'inherit' },
);
if (compiled.status !== 0) {
  rmSync(temporary, { recursive: true, force: true });
  process.exit(compiled.status ?? 1);
}
const result = spawnSync(
  process.execPath,
  [
    '--no-experimental-strip-types',
    '--require',
    './scripts/test-register.cjs',
    '--test',
    `--test-concurrency=${full ? 1 : 4}`,
    ...files,
  ],
  { cwd: root, env, stdio: 'inherit' },
);
rmSync(temporary, { recursive: true, force: true });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
