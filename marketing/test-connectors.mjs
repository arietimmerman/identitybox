import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from './server.mjs';

test('connector browsing supports pagination, filtering, reloads and no-script discovery',async()=>{
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/integrations');
  const visible=page.locator('.connector-tile:visible');
  await page.locator('.connector-controls').waitFor();
  assert.equal(await visible.count(),8);
  const found=new Set();
  for(let n=1;n<=4;n++){
   for(const href of await visible.evaluateAll(cards=>cards.map(c=>c.getAttribute('href'))))found.add(href);
   assert.equal(await page.locator('.connector-page-label').innerText(),`Page ${n} of 4`);
   if(n<4)await page.getByRole('button',{name:'Next →',exact:true}).click();
  }
  assert.equal(found.size,32);assert.equal(await page.getByRole('button',{name:'Next →',exact:true}).isDisabled(),true);
  await page.reload();assert.equal(await page.locator('.connector-page-label').innerText(),'Page 4 of 4');
  await page.getByLabel('Search connectors').fill('workday');assert.equal(await visible.count(),1);
  await visible.first().click();assert.ok(page.url().endsWith('/integrations/workday'));
  await page.getByRole('heading',{name:'Workday® Connected to governance.'}).waitFor();
  await page.goBack();assert.equal(await page.getByLabel('Search connectors').inputValue(),'workday');
  await page.getByRole('button',{name:'Clear filters'}).click();
  await page.getByLabel('Category',{exact:true}).selectOption('Workforce sources');assert.equal(await visible.count(),3);
  await page.getByLabel('Search connectors').fill('no-such-system');assert.equal(await visible.count(),0);
  assert.equal(await page.locator('.connector-empty').isVisible(),true);
  await page.getByRole('button',{name:'Clear filters'}).click();assert.equal(await visible.count(),8);
  for(const width of [1440,768,390,320]){
   await page.setViewportSize({width,height:1000});
   await page.goto(base+'/integrations');await page.locator('.connector-controls').waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'catalog '+width);
   for(const route of found){
    await page.goto(base+route);await page.locator('h1').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,route+' '+width);
    assert.equal(await page.locator('h1').count(),1);
   }
  }
  assert.deepEqual(errors,[]);
  const noJs=await browser.newPage({javaScriptEnabled:false});await noJs.goto(base+'/integrations');
  assert.equal(await noJs.locator('.connector-tile:visible').count(),32);
  assert.equal(await noJs.locator('.connector-controls').isVisible(),false);
 }finally{await browser.close();await new Promise(r=>server.close(r))}
});
