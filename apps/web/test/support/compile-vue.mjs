import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { after } from 'node:test';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';

const require = createRequire(import.meta.url);
const directory = await mkdtemp(join(tmpdir(), 'identitybox-ui-'));
after(() => rm(directory, { recursive: true, force: true }));
let serial = 0;
const constructors = { Document: globalThis.Document, ShadowRoot: globalThis.ShadowRoot };
globalThis.Document ??= class Document {};
globalThis.ShadowRoot ??= class ShadowRoot {};
after(() => {
  for (const [key, value] of Object.entries(constructors)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});

export async function compileExports(contents, stubs = {}) {
  const result = await build({
    stdin: {
      contents,
      resolveDir: fileURLToPath(new URL('../../src', import.meta.url)),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    plugins: [
      {
        name: 'vue-components',
        setup(plugin) {
          plugin.onResolve({ filter: /^vue$/ }, () => ({
            path: require.resolve('vue'),
            external: true,
          }));
          plugin.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
            const stub = Object.entries(stubs).find(([suffix]) => path.endsWith(suffix));
            if (stub) return { contents: stub[1], loader: 'js' };
            const { descriptor } = parse(await readFile(path, 'utf8'), { filename: path });
            return {
              contents: compileScript(descriptor, { id: path, inlineTemplate: true }).content,
              loader: 'ts',
              resolveDir: dirname(path),
            };
          });
        },
      },
    ],
  });
  const bundle = join(directory, `${serial++}.mjs`);
  await writeFile(bundle, result.outputFiles[0].text);
  return import(pathToFileURL(bundle).href);
}
export async function compile(path) {
  return (await compileExports(`export { default } from './${path}';`)).default;
}
