import {readFile} from 'node:fs/promises';
import {searchPages} from '../public/site-search.mjs';
const query = process.argv.slice(2).join(' ');
if (!query.trim()) {
  process.stderr.write('Usage: node marketing/scripts/search-site.mjs "access reviews"\n');
  process.exitCode = 2;
} else {
  const entries = JSON.parse(await readFile(new URL('../public/search-index.json', import.meta.url), 'utf8'));
  process.stdout.write(JSON.stringify(searchPages(entries, query), null, 2) + '\n');
}
