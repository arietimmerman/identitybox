import {writeFile} from 'node:fs/promises';
import path from 'node:path';
export function plainText(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n) => String.fromCodePoint(n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[n])).replace(/\s+/g, ' ').trim();
}
export async function writeSearchIndex({results, dir}) {
  const entries = results.filter(page => page.outputPath?.endsWith('.html')).map(page => ({
    url: '/' + path.relative(dir.output, page.outputPath).split(path.sep).join('/'),
    title: plainText(page.content.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/ — Limosa Identitybox$/, ''),
    text: plainText(page.content.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] || ''),
  })).sort((a, b) => a.url.localeCompare(b.url));
  await writeFile(path.join(dir.output, 'search-index.json'), JSON.stringify(entries) + '\n');
}
