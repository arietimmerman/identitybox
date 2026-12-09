import {readFileSync} from 'node:fs';
import {writeSearchIndex} from './scripts/search-index.mjs';
import {loadSiteConfig} from './scripts/site-config.mjs';
import {connectors, connectorBrowser} from './scripts/connector-pages.mjs';

export default function (config) {
  const site = loadSiteConfig();
  config.on('eleventy.after', writeSearchIndex);
  config.addGlobalData('updates', () => JSON.parse(readFileSync(new URL('./content/updates.json', import.meta.url), 'utf8')));
  config.addWatchTarget('./content/updates.json');
  config.addGlobalData('site', site);
  config.addGlobalData('connectors', connectors);
  config.addGlobalData('mcpUrl', site.mcpUrl);
  config.addGlobalData('layout', 'base.njk');
  config.addGlobalData('year', () => new Date().getUTCFullYear());
  config.addGlobalData('eleventyComputed', {
    canonical: data => data.route && new URL(data.route, site.marketingOrigin).href,
    social: data => data.route && new URL('/social/' + (data.route.slice(1).replaceAll('/', '-') || 'home') + '.png', site.marketingOrigin).href,
  });
  config.addShortcode('connectorCatalog', connectorBrowser);
  config.addWatchTarget('./scripts/connector-pages.mjs');
  config.addWatchTarget('./site.config.json', {resetConfig: true});
  return {
    dir: {input: 'pages', includes: '../templates', output: process.env.MARKETING_OUTPUT_DIR || 'public'},
    templateFormats: ['md', 'njk', '11ty.js'],
    markdownTemplateEngine: 'njk',
    htmlTemplateEngine: 'njk',
  };
}
