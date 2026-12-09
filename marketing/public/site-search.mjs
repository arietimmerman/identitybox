// Public, dependency-free matching engine shared by the UI and command-line clients.
export const MAX_QUERY_LENGTH = 200;
export function normalizeText(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}
export function normalizeQuery(query) {
  return normalizeText(query.trim()).slice(0, MAX_QUERY_LENGTH).trim();
}
export function searchPages(entries, query, {limit = 20} = {}) {
  const normalized = normalizeQuery(query);
  if (!normalized) return [];
  const terms = normalized.split(/\s+/);
  return entries.map(entry => {
    const title = normalizeText(entry.title), text = normalizeText(entry.text);
    const score = terms.every(term => (title + ' ' + text).includes(term))
      ? terms.reduce((sum, term) => sum + (title.includes(term) ? 10 : 1), 0) : 0;
    return {...entry, score};
  }).filter(entry => entry.score)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'en') || a.url.localeCompare(b.url, 'en'))
    .slice(0, Math.max(0, limit));
}
