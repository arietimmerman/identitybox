import {readFileSync} from 'node:fs';

function origin(value, name) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be an HTTP(S) origin without a path, credentials, query or fragment`);
  }
  return url.origin;
}
function endpoint(value, base, name) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    throw new Error(`${name} must be a path on the product origin`);
  }
  const url = new URL(value, base);
  if (url.origin !== base || url.search || url.hash) throw new Error(`${name} must be a product path without query or fragment`);
  return url.href;
}
export function loadSiteConfig(env = process.env) {
  const defaults = JSON.parse(readFileSync(new URL('../site.config.json', import.meta.url), 'utf8'));
  const marketingOrigin = origin(env.MARKETING_PUBLIC_ORIGIN || defaults.marketingOrigin, 'marketingOrigin');
  const productOrigin = origin(env.MARKETING_APP_ORIGIN || defaults.productOrigin, 'productOrigin');
  return {
    repositoryUrl: defaults.repositoryUrl,
    issuesUrl: `${defaults.repositoryUrl}/issues`,
    securityPolicyUrl: `${defaults.repositoryUrl}/blob/main/SECURITY.md`,
    licenseUrl: `${defaults.repositoryUrl}/blob/main/LICENSE.md`,
    marketingOrigin,
    productOrigin,
    productUrl: `${productOrigin}/`,
    demoUrl: endpoint(env.MARKETING_DEMO_PATH || defaults.demoPath, productOrigin, 'demoPath'),
    mcpUrl: endpoint(env.MARKETING_MCP_PATH || defaults.mcpPath, productOrigin, 'mcpPath'),
    socialUrl: new URL('/social/limosa.png', marketingOrigin).href,
  };
}
