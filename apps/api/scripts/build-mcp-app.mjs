import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const source = new URL('../mcp-app/', import.meta.url);
const out = new URL('../dist/', import.meta.url);
const bundle = await build({
  entryPoints: [new URL('app.js', source).pathname],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
});
const html = await readFile(new URL('app.html', source), 'utf8');
await mkdir(out, { recursive: true });
await writeFile(
  new URL('mcp-app.html', out),
  html.replace(
    '<!-- app -->',
    () =>
      '<script>' + bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>',
  ),
);
