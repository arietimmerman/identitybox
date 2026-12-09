import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createRunner } from '../server.mjs';
const token = 'test-token-'.repeat(8);
test('malformed pipelines cannot consume execution slots or tenant rate limits', async () => {
  let executions = 0;
  await withServer(async () => {
    executions++;
    return {mapped:{},steps:[],runtime:'identitybox-js-v1'};
  }, async request => {
    const tenantId = randomUUID();
    const rule = {target:'label',value:'Alice',inputs:{},missing:'skip',transforms:[]};
    const invalid = [null, {}, {...rule,transforms:[null]},
      {...rule,transforms:[{op:'javascript',runtime:'unknown',code:'function transform() {}'}]},
      {...rule,inputs:{constructor:'unsafe'}}];
    for (let i = 0; i < 35; i++) {
      assert.equal((await request({tenantId,rules:[invalid[i % invalid.length]]})).status,400);
    }
    assert.equal(executions,0);
    for (let i = 0; i < 30; i++) assert.equal((await request({tenantId,rules:[rule]})).status,200);
    assert.equal(executions,30);
    assert.equal((await request({tenantId,rules:[rule]})).status,429);
  });
});
async function withServer(execute, work, options = {}) {
  const {server} = createRunner({token,image:'sha256:test',execute,...options});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try { await work((body, auth = token) => fetch(origin + '/execute',{method:'POST',headers:{Authorization:'Bearer ' + auth,'Content-Type':'application/json'},body:JSON.stringify(body)})); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
test('runner authenticates requests and isolates tenant concurrency budgets', async () => {
  const pending = [];
  await withServer(() => new Promise(resolve => pending.push(resolve)),async request => {
    const tenantId = randomUUID(), body = {tenantId,rules:[]};
    assert.equal((await request(body,'wrong')).status,401);
    const a = request(body), b = request(body);
    while (pending.length < 2) await new Promise(resolve => setTimeout(resolve,5));
    assert.equal((await request(body)).status,429);
    const other = request({tenantId:randomUUID(),rules:[]});
    while (pending.length < 3) await new Promise(resolve => setTimeout(resolve,5));
    pending.forEach(resolve => resolve({mapped:{},steps:[],runtime:'identitybox-js-v1'}));
    assert.deepEqual((await Promise.all([a,b,other])).map(result => result.status),[200,200,200]);
  });
});
test('cleanup failures stop further execution', async () => {
  let count = 0;
  await withServer(async () => { count++; throw new Error('CLEANUP_FAILED'); },async request => {
    const body = {tenantId:randomUUID(),rules:[]};
    assert.equal((await request(body)).status,503);
    assert.equal((await request(body)).status,503);
    assert.equal(count,1);
  });
});
test('maintenance fails closed, avoids overlapping scans, and recovers only after verified cleanup', async () => {
  let fail = true, calls = 0, release;
  const blocked = new Promise(resolve => { release = resolve; });
  const modes = [];
  const { server, maintain } = createRunner({ token, image:'sha256:test',
    execute:async () => ({mapped:{},steps:[],runtime:'identitybox-js-v1'}),
    reap:async all => { calls++; modes.push(all); await blocked; if (fail) throw Object.assign(new Error('Docker temporarily unavailable'), {code:'EAGAIN'}); },
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const request = () => fetch(`http://127.0.0.1:${server.address().port}/execute`, { method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({tenantId:randomUUID(),rules:[]}) });
  try {
    const first = maintain(); await maintain(); assert.equal(calls,1);
    release(); await first;
    assert.equal((await request()).status,503);
    await maintain(); assert.equal((await request()).status,503);
    fail = false; await maintain();
    assert.deepEqual(modes,[false,true,true]);
    assert.equal((await request()).status,200);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
test('recovery waits for in-flight jobs before removing leftover sandboxes', async () => {
  let release, started, calls = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const accepted = new Promise(resolve => { started = resolve; });
  const { server, markUnhealthy, maintain } = createRunner({ token,image:'sha256:test',execute:() => { started(); return pending; },reap:async all => { assert.equal(all,true); calls++; } });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const response = fetch(`http://127.0.0.1:${server.address().port}/execute`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({tenantId:randomUUID(),rules:[]})});
    await accepted;
    markUnhealthy(); await maintain(); assert.equal(calls,0);
    release({mapped:{},steps:[],runtime:'identitybox-js-v1'}); await response;
    await maintain(); assert.equal(calls,1);
  } finally { release({mapped:{},steps:[],runtime:'identitybox-js-v1'}); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
test('tenant execution rate is bounded without a growing queue', async () => {
  await withServer(async () => ({mapped:{},steps:[],runtime:'identitybox-js-v1'}),async request => {
    const body = {tenantId:randomUUID(),rules:[]};
    for (let i = 0; i < 30; i++) assert.equal((await request(body)).status,200);
    assert.equal((await request(body)).status,429);
  });
});
test('batch requests validate bounded records and pass batch mode to the sandbox executor', async () => {
  let batch = false, received;
  await withServer(async (records, _image, _transport, isBatch) => { batch = isBatch; received = records; return {mapped:{'0':{label:'ALICE'}},steps:[],runtime:'identitybox-js-v1'}; }, async request => {
    const tenantId = randomUUID(), rules = [{target:'label',value:'Alice',inputs:{},missing:'skip',transforms:[]}];
    assert.equal((await request({tenantId,batch:true,records:[{id:'0',rules}]})).status,200);
    assert.equal(batch,true);
    assert.deepEqual(received,[{id:'0',rules}]);
    assert.equal((await request({tenantId,batch:true,records:[{id:'0',rules},{id:'0',rules}]})).status,400);
    assert.equal((await request({tenantId,batch:true,records:[{id:'__proto__',rules}]})).status,400);
    assert.equal((await request({tenantId,batch:true,rules:[],records:Array.from({length:101},(_,i)=>({id:String(i),rules}))})).status,400);
  });
});

test('small-host concurrency limit applies across tenants and releases slots', async () => {
  let release, started;
  const running = new Promise(resolve => { started = resolve; });
  await withServer(() => { started(); return new Promise(resolve => { release = resolve; }); }, async request => {
    const first = request({tenantId:randomUUID(),rules:[]});
    await running;
    assert.equal((await request({tenantId:randomUUID(),rules:[]})).status,429);
    release({mapped:{},steps:[],runtime:'identitybox-js-v1'});
    assert.equal((await first).status,200);
    const next = request({tenantId:randomUUID(),rules:[]});
    // The second execution installs a new resolver after the request is admitted.
    const previous = release;
    while (release === previous) await new Promise(resolve => setTimeout(resolve,5));
    release({mapped:{},steps:[],runtime:'identitybox-js-v1'});
    assert.equal((await next).status,200);
  }, {maxConcurrent:1});
});
test('runner rejects invalid concurrency limits', () => {
  for (const maxConcurrent of [0, 9, NaN, 1.5])
    assert.throws(() => createRunner({token,image:'sha256:test',maxConcurrent}), /TRANSFORM_MAX_CONCURRENT/);
});
