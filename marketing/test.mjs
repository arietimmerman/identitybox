import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServer} from './server.mjs';
test('serves pages and durably accepts only validated same-origin inquiries',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'marketing-'));const server=createServer({monthlyLimit:2,dataDir:dir,origin:'http://localhost:3090',deliverInquiry:async inquiry=>{assert.equal(inquiry.kind,'sales');return 'test-mail-id'}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 try{
 assert.equal((await fetch(base+'/')).status,200);for(const route of ['/environments','/features/joiner-mover-leaver','/features/provisioning','/features/segregation-of-duties','/features/reporting','/workflows','/implementation','/evaluation','/resources','/ai','/updates','/architecture','/platform','/contact','/privacy','/terms','/integrations','/security','/solutions','/features/identity-inventory','/features/access-requests','/features/access-reviews','/features/roles-and-lifecycle']) assert.equal((await fetch(base+route)).status,200);assert.equal((await fetch(base+'/screenshots/identity-configuration.png')).headers.get('content-type'),'image/png');assert.equal((await fetch(base+'/data/requests.jsonl')).status,404);
 for(const asset of ['ai-governance-transparent','ai-development-transparent']){const response=await fetch(base+'/illustrations/'+asset+'.webp');assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/webp');}assert.equal((await fetch(base+'/illustrations/missing.webp')).status,404);
 const post=(body,origin='http://localhost:3090')=>fetch(base+'/api/requests',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post({})).status,400);assert.equal((await post({},'https://elsewhere.example')).status,403);
 assert.equal((await post({kind:'sales',name:'Test',email:'test@example.com',message:'Please arrange a conversation'})).status,202);
 const saved=JSON.parse((await readFile(path.join(dir,'requests.jsonl'),'utf8')).trim());assert.equal(saved.status,'new');assert.equal(saved.kind,'sales');
 }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});

test('release metadata requires stable calendar versions and accessible screenshot descriptions',async()=>{
 const {validateRelease}=await import('./scripts/publish-updates.mjs');
 const item={id:'example-release',date:'2026-11-10',version:'2026.11.10.1',title:'Clearer access decisions',summary:'Review approvals with context.'};
 assert.equal(validateRelease(item),item);
 assert.throws(()=>validateRelease({...item,version:'2026.11.09.1'}),/version/);
 assert.throws(()=>validateRelease({...item,version:'2026.11.10.0'}),/version/);
 assert.throws(()=>validateRelease({...item,date:'2026-02-30'}),/Invalid release/);
 assert.throws(()=>validateRelease({...item,image:'/screenshots/example.png'}),/alt text/);
 assert.equal(validateRelease({...item,image:'/screenshots/example.png',imageAlt:'Example approval screen'}).imageAlt,'Example approval screen');
});

test('publisher rejects duplicate versions and keeps daily numbering stable on reruns',async()=>{
 const {mkdir,writeFile}=await import('node:fs/promises');
 const {pathToFileURL}=await import('node:url');
 const {publishUpdates}=await import('./scripts/publish-updates.mjs');
 const dir=await mkdtemp(path.join(os.tmpdir(),'marketing-releases-'));
 try{
  await mkdir(path.join(dir,'content'));await mkdir(path.join(dir,'releases'));
  await writeFile(path.join(dir,'content/updates.json'),'[]');
  const a={id:'first',date:'2026-11-10',version:'2026.11.10.1',title:'First update',summary:'First improvement.'};
  const b={...a,id:'second'};
  await writeFile(path.join(dir,'releases/first.json'),JSON.stringify(a));
  await writeFile(path.join(dir,'releases/second.json'),JSON.stringify(b));
  const base=pathToFileURL(dir+'/');
  await assert.rejects(publishUpdates(base),/Duplicate release version/);
  assert.equal(await readFile(path.join(dir,'content/updates.json'),'utf8'),'[]');
  b.version='2026.11.10.2';
  await writeFile(path.join(dir,'releases/second.json'),JSON.stringify(b));
  await writeFile(path.join(dir,'releases/next-day.json'),JSON.stringify({...a,id:'next-day',date:'2026-11-11',version:'2026.11.11.1'}));
  await publishUpdates(base);
  const first=await readFile(path.join(dir,'content/updates.json'),'utf8');
  assert.deepEqual(JSON.parse(first).map(i=>i.version),['2026.11.11.1','2026.11.10.2','2026.11.10.1']);
  await publishUpdates(base);assert.equal(await readFile(path.join(dir,'content/updates.json'),'utf8'),first);
 }finally{await rm(dir,{recursive:true,force:true})}
});

test('every selectable connector has a detail route and read-only guides do not promise writes',async()=>{
 const {connectors}=await import('./scripts/connector-pages.mjs');
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  assert.equal(connectors.length,32);
  for(const connector of connectors){
   const response=await fetch(base+'/integrations/'+connector.id);
   assert.equal(response.status,200,connector.id);
   const html=await response.text();
   assert.match(html,new RegExp('/integrations/'+connector.id+'"'));
   assert.ok(html.includes('integration architecture'),connector.id);
   assert.ok(html.includes('Connection settings'),connector.id);
   if(connector.readonly){assert.ok(html.includes('It does not write changes to the source system.'),connector.id);assert.ok(!html.includes('Supported changes return through the connector'),connector.id);}
  }
  for(const route of ['/integrations/unknown','/integrations/connector-pages.mjs','/integrations/%2e%2e/server.mjs'])assert.equal((await fetch(base+route)).status,404,route);
 }finally{await new Promise(r=>server.close(r))}
});

test('contact email uses the configured inbox, visitor reply address and provider acknowledgement', async () => {
 const {sendInquiry} = await import('./inquiry-mail.mjs');
 const project = '00000000-0000-4000-8000-000000000001';
 const env = {
  MARKETING_CONTACT_TO: 'team@example.com', MAIL_FROM_ADDRESS: 'website@example.com',
  MARKETING_SCALEWAY_DSN: `scaleway+api://${project}:test-key@default?region=fr-par`,
 };
 const inquiry = {id:'ref', name:'Visitor', kind:'support', email:'visitor@example.org', message:'Question about <access>'};
 const mailId = await sendInquiry(inquiry, env, async (url, options) => {
  assert.equal(url,'https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails');
  const mail = JSON.parse(options.body);
  assert.deepEqual(mail.to,[{email:env.MARKETING_CONTACT_TO}]);
  assert.equal(mail.from.email,env.MAIL_FROM_ADDRESS);
  assert.deepEqual(mail.additional_headers,[{key:'Reply-To',value:inquiry.email},{key:'Auto-Submitted',value:'auto-generated'}]);
  assert.equal(options.redirect,'error');
  assert.match(mail.text,/Question about <access>/);
  assert.match(mail.html,/Question about &lt;access&gt;/);
  return Response.json({emails:[{id:'mail-id',status:'new'}]});
 });
 assert.equal(mailId,'mail-id');
 for (const response of [new Response(null,{status:403}),Response.json({}),Response.json({emails:[{id:'id',status:'failed'}]})]) {
  await assert.rejects(sendInquiry(inquiry,env,async()=>response));
 }
});

test('unconfirmed mail returns a retryable error and preserves the inquiry',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'contact-mail-'));
 const origin='http://localhost:3090';
 let attempts=0;
 const server=createServer({monthlyLimit:2,origin,dataDir:dir,deliverInquiry:async()=>{attempts++;throw Error('unavailable')}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true})});
 const post=input=>fetch(`http://127.0.0.1:${server.address().port}/api/requests`,{
  method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(input),
 });
 const inquiry={kind:'support',name:'Visitor',email:'visitor@example.com',message:'Support request'};
 assert.equal((await post({...inquiry,email:'a@example.com,b@example.org'})).status,400);
 assert.equal((await post({...inquiry,website:'bot'})).status,202);
 for(const field of ['to','cc','bcc','from','headers','subject']) assert.equal((await post({...inquiry,[field]:'other@example.com'})).status,400);
 assert.equal(attempts,0);
 assert.equal((await post(inquiry)).status,503);
 assert.equal(attempts,1);
 assert.equal(JSON.parse(await readFile(path.join(dir,'requests.jsonl'),'utf8')).message,inquiry.message);
});

test('monthly attempt slots persist and concurrent submissions cannot exceed the cap',async t=>{
 const {reserveMailAttempt}=await import('./server.mjs');
 const dir=await mkdtemp(path.join(os.tmpdir(),'contact-quota-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const date=new Date('2026-11-30T23:59:59Z');
 for(const limit of [0,-1,NaN,301]) assert.equal(await reserveMailAttempt(dir,limit,date),false);
 const attempts=await Promise.all(Array.from({length:10},()=>reserveMailAttempt(dir,2,date)));
 assert.equal(attempts.filter(Boolean).length,2);
 assert.equal(await reserveMailAttempt(dir,2,date),false);
 assert.equal(await reserveMailAttempt(dir,2,new Date('2026-12-01T00:00:00Z')),true);
});

test('a zero mail budget keeps valid inquiries available for follow-up without contacting Scaleway',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'contact-paused-'));
 const origin='http://localhost:3090';
 let calls=0;
 const server=createServer({monthlyLimit:0,origin,dataDir:dir,deliverInquiry:async()=>{calls++}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true})});
 const response=await fetch(`http://127.0.0.1:${server.address().port}/api/requests`,{
  method:'POST',headers:{origin,'Content-Type':'application/json'},
  body:JSON.stringify({kind:'sales',name:'Visitor',email:'visitor@example.com',message:'Demo inquiry'}),
 });
 assert.equal(response.status,202);
 assert.deepEqual(await response.json(),{accepted:true,delivery:'stored'});
 assert.equal(calls,0);
 assert.equal(JSON.parse(await readFile(path.join(dir,'requests.jsonl'),'utf8')).kind,'sales');
});
