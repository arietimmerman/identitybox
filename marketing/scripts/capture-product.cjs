// Run from the repository root. Requires the local product frontend and database.
const path = require('node:path');
const fs = require('node:fs/promises');
const root = path.resolve(__dirname, '../..');
process.env.TS_NODE_PROJECT = path.join(root, 'apps/api/tsconfig.json');
process.env.NODE_ENV = 'development';
process.env.API_ERROR_LOG_FILE = '/tmp/identitybox-marketing-capture-errors.log';
require('ts-node/register/transpile-only');
require('reflect-metadata');
const { adminSource } = require('../../apps/api/src/platform/database/data-source');
const { createTenant } = require('../../apps/api/src/modules/tenants/tenant-create');
const { chromium } = require('playwright');
(async () => {
  for (const key of ['DATABASE_URL', 'ADMIN_DATABASE_URL']) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env[key]).hostname))
      throw Error('Screenshot fixtures require a loopback-only local database');
  }
  // Keep fixtures and schema changes isolated from the developer's existing tenants.
  const bootstrap = await adminSource().initialize();
  try {
    const rows = await bootstrap.query("SELECT 1 FROM pg_database WHERE datname='identitybox_marketing_screenshots'");
    if (!rows.length) await bootstrap.query('CREATE DATABASE identitybox_marketing_screenshots');
  } finally { await bootstrap.destroy(); }
  for (const key of ['DATABASE_URL', 'ADMIN_DATABASE_URL']) {
    const url = new URL(process.env[key]); url.pathname = '/identitybox_marketing_screenshots'; process.env[key] = url.toString();
  }
  const source = await adminSource().initialize();
  await source.runMigrations({transaction:'all'});
  let tenant;
  try {
    [tenant] = await source.query("SELECT id FROM tenants WHERE name='Acme · Marketing examples'");
    if (!tenant) tenant = await createTenant(source, 'Acme · Marketing examples', 'johndoe@example.com', true);
    await source.transaction(async m => {
      await m.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor','marketing:screenshot-fixtures',true)", [tenant.id]);
      await m.query('UPDATE tenants SET credential_provider_links=$2 WHERE id=$1', [tenant.id,JSON.stringify({'acme-azure':'Acme · Azure Key Vault','acme-aws':'Acme · AWS Secrets Manager'})]);
      await m.query("UPDATE identities SET display_name='John Doe' WHERE tenant_id=$1 AND email='johndoe@example.com'", [tenant.id]);
      await m.query("UPDATE users SET identity_id=(SELECT id FROM identities WHERE tenant_id=$1 AND email='johndoe@example.com') WHERE tenant_id=$1 AND email='johndoe@example.com'", [tenant.id]);
    });
  } finally { await source.destroy(); }
  // Only the temporary capture API sees these nonfunctional provider aliases.
  process.env.CREDENTIAL_PROVIDERS = JSON.stringify({
    'acme-azure': { tenantId: tenant.id, type: 'azure-key-vault', vaultUrl: 'https://acme-example.vault.azure.net', secrets: {'hr-api-token':'example-hr-token','directory-client-secret':'example-directory-secret','scim-provisioning-token':'example-scim-token'} },
    'acme-aws': { tenantId: tenant.id, type: 'aws-secrets-manager', region: 'eu-west-1', secrets: {'engineering-api-token':'example/engineering','service-desk-token':'example/service-desk'} },
  });
  const { createApp } = require('../../apps/api/src/main');
  const app = await createApp();
  await app.listen(0, '127.0.0.1');
  const api = await app.getUrl();
  let browser;
  try {
    const auth = await fetch(api+'/auth/development-login', {method:'POST',headers:{'content-type':'application/json','x-tenant-id':tenant.id},body:JSON.stringify({email:'johndoe@example.com'})});
    if(!auth.ok) throw Error('John Doe login failed: '+auth.status);
    const {token} = await auth.json();
    const headers={'content-type':'application/json','x-tenant-id':tenant.id,authorization:'Bearer '+token};
    const session=await (await fetch(api+'/auth/session',{headers})).json();
    if(!session.userId || session.anonymousDemo || !session.isAdmin)throw Error('Expected an authenticated John Doe administrator');
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1});
    await page.route(/^http:\/\/localhost:5173\/(?:auth|api)\//,async route=>{
      const url=new URL(route.request().url());
      const response=await route.fetch({url:api+url.pathname+url.search});
      await route.fulfill({response});
    });
    await page.addInitScript(({id,token})=>sessionStorage.setItem('identitybox.token.'+id,token),{id:tenant.id,token});
    await fs.mkdir(path.join(root,'marketing/public/screenshots'),{recursive:true});
    for(const hash of ['identities','applications','identity-configuration','credential-providers','dashboard','roles','access-request-admin','certification-campaigns']) {
      await page.goto('http://localhost:5173/'+tenant.id+'/#'+hash);
      await page.waitForLoadState('networkidle');
      await page.locator('.workspace-logout').waitFor();
      if(hash==='credential-providers') {
        await page.getByRole('heading',{name:'Acme · Azure Key Vault',exact:true}).waitFor();
        await page.locator('details').first().evaluate(el=>el.open=true);
      }
      // Network idle can occur before a newly selected Vue screen starts loading.
      // Wait for screen-specific populated content before saving permanent assets.
      const ready = {
        identities: 'main tbody tr', applications: 'main article.card',
        'identity-configuration': 'main input', 'credential-providers': 'main details',
        dashboard: 'main h1', roles: 'main tbody tr',
        'access-request-admin': 'main input', 'certification-campaigns': 'main table tbody tr',
      };
      await page.locator(ready[hash]).first().waitFor({state:'visible'});
      await page.waitForFunction(() => !/Loading(?: dashboard| roles)?[… .]/.test(document.querySelector('main')?.innerText || ''));
      if (await page.locator('main .alert-danger').count()) throw Error('Capture screen contains an error: '+hash);
      const text=await page.locator('body').innerText();
      if(text.includes('Public demo') || text.includes('Please log in'))throw Error('Unexpected anonymous or logged-out capture');
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:path.join(root,'marketing/public/screenshots',hash+'.png')});
      const main=await page.locator('main').boundingBox();
      const table=page.locator('main table').last();
      const bounds=await table.count() ? await table.boundingBox() : null;
      const height=bounds ? Math.min(main.height,bounds.y+bounds.height-main.y+85) : main.height;
      await page.screenshot({path:path.join(root,'marketing/public/screenshots',hash+'-detail.png'),clip:{x:main.x,y:main.y,width:main.width,height}});
      console.log('Captured authenticated example screen and focused crop: '+hash);
    }
    await page.setViewportSize({width:390,height:844});
    await page.goto('http://localhost:5173/'+tenant.id+'/#identities');
    await page.waitForLoadState('networkidle');
    await page.locator('.workspace-logout').waitFor({state:'attached'});
    await page.locator('main tbody tr').first().waitFor();
    await page.screenshot({path:'/tmp/limosa-authenticated-mobile.png',fullPage:true});
    await page.unrouteAll({behavior:'wait'});
    await fetch(api+'/auth/logout' ,{method:'POST',headers,body:'{}'});
  } finally {if(browser)await browser.close();await app.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1});
