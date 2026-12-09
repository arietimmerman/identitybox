// Compatibility entry point: run from either the repository or marketing directory.
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {Script} from 'node:vm';

// The browser bundle is served directly, so reject syntax errors before publishing pages.
new Script(await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), {filename:'public/app.js'});

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const {default: Eleventy} = await import('@11ty/eleventy');
const site = new Eleventy('pages', process.env.MARKETING_OUTPUT_DIR || 'public', {
  configPath: 'eleventy.config.mjs',
});
await site.write();
