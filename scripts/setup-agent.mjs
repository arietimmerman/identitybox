import { copyFileSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Finite setup for cloud agents and fresh local checkouts; no services or migrations.
const root = fileURLToPath(new URL('../', import.meta.url));
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error('Identitybox requires Node.js 22 or later. Select Node 22 in your environment.');
  process.exit(1);
}
const result = spawnSync('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
try {
  copyFileSync(`${root}.env.example`, `${root}.env`, constants.COPYFILE_EXCL);
  console.log('Created .env with local development defaults.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Preserved existing .env.');
}
console.log('Ready for npm run build and npm test. See docs/cloud-development.md for runtime setup.');
