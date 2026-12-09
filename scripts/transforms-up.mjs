import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const envPath = '.env';
let env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
if (!/^TRANSFORM_RUNNER_TOKEN=.+$/m.test(env)) {
  const token = randomBytes(32).toString('hex');
  env = env.replace(/^TRANSFORM_RUNNER_TOKEN=.*\n?/m, '');
  env += `${env.endsWith('\n') || !env ? '' : '\n'}TRANSFORM_RUNNER_URL=http://127.0.0.1:4010\nTRANSFORM_RUNNER_TOKEN=${token}\n`;
  writeFileSync(envPath, env, { mode: 0o600 });
  console.log('Created local transform runner credentials in .env');
}

for (const args of [
  ['docker', 'build', '-f', 'apps/transform-runner/sandbox/Dockerfile', '-t', 'identitybox-transform-sandbox:1', '.'],
  ['docker', 'compose', '-f', 'compose.transforms.yaml', 'up', '-d', '--build']
]) {
  const result = spawnSync(args[0], args.slice(1), { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
