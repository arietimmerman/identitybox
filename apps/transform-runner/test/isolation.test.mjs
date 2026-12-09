import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRuntime, executeSandbox } from '../supervisor.mjs';
const enabled = process.env.TEST_GVISOR === '1';
test('live gVisor batch returns every record with isolated JavaScript contexts', {skip:!enabled}, async () => {
  const image = await checkRuntime(process.env.TRANSFORM_SANDBOX_IMAGE ?? 'identitybox-transform-sandbox:1');
  const records = Array.from({length:50},(_,i)=>({id:String(i),rules:[{target:'label',value:`value ${i}`,inputs:{},missing:'error',transforms:[{op:'javascript',runtime:'identitybox-js-v1',code:'function transform(value) { globalThis.counter = (globalThis.counter || 0) + 1; return value.toUpperCase() + ":" + globalThis.counter; }'}]}]}));
  const result = await executeSandbox(records,image,undefined,true);
  assert.equal(Object.keys(result.mapped).length,50);
  for (let i=0;i<50;i++) assert.equal(result.mapped[String(i)].label,`VALUE ${i}:1`);
  const large = records.slice(0,2).map(record => ({...record,rules:[{...record.rules[0],transforms:[{op:'javascript',runtime:'identitybox-js-v1',code:'function transform() { return "X".repeat(150000); }'}]}]}));
  await assert.rejects(executeSandbox(large,image,undefined,true),/OUTPUT_LIMIT/);
});
test('live gVisor sandbox: JavaScript, blocked capabilities, timeout and clean subsequent execution', {skip:!enabled}, async () => {
  const image = await checkRuntime(process.env.TRANSFORM_SANDBOX_IMAGE ?? 'identitybox-transform-sandbox:1');
  function run(code) {
    return executeSandbox([{target:'label',value:' ALICE ',inputs:{surname:'Smith'},missing:'skip',transforms:[{op:'javascript',runtime:'identitybox-js-v1',code}]}],image);
  }
  assert.equal((await run('function transform(value, inputs) { return value.trim().toLowerCase() + " " + inputs.surname; }')).mapped.label,'alice Smith');
  assert.equal((await run('function transform() { return [typeof process, typeof require, typeof fetch].join(","); }')).mapped.label,'undefined,undefined,undefined');
  await assert.rejects(run('function transform() { while (true) {} }'),/TIMEOUT/);
  await assert.rejects(run('function transform() { return "x".repeat(300000); }'),/TRANSFORM_FAILED|OUTPUT_LIMIT/);
  await assert.rejects(run('function transform() { return Promise.resolve(1); }'),/TRANSFORM_FAILED/);
  await assert.rejects(run('function transform() { return NaN; }'),/TRANSFORM_FAILED/);
  await assert.rejects(run('function transform() { return Function("return process")(); }'),/TRANSFORM_FAILED/);
  assert.equal((await run('function transform() { return "clean"; }')).mapped.label,'clean');
});
