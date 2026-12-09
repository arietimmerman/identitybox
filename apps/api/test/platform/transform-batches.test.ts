import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import { TransformService } from '../../src/platform/transforms/service';
import { AttributeMapping, MAX_BYTES, RUNTIME_VERSION } from '../../src/platform/transforms/core';

const rules: AttributeMapping[] = [
  {
    target: 'label',
    sourcePath: ['name'],
    missing: 'error',
    transforms: [
      {
        op: 'javascript',
        runtime: RUNTIME_VERSION,
        code: 'function transform(value) { return value.toUpperCase(); }',
      },
    ],
  },
];
function runner(t: TestContext, execute: (body: any) => Response | Promise<Response>) {
  const oldUrl = process.env.TRANSFORM_RUNNER_URL,
    oldToken = process.env.TRANSFORM_RUNNER_TOKEN;
  process.env.TRANSFORM_RUNNER_URL = 'http://127.0.0.1:9999';
  process.env.TRANSFORM_RUNNER_TOKEN = 'test-token-'.repeat(4);
  t.after(() => {
    if (oldUrl === undefined) delete process.env.TRANSFORM_RUNNER_URL;
    else process.env.TRANSFORM_RUNNER_URL = oldUrl;
    if (oldToken === undefined) delete process.env.TRANSFORM_RUNNER_TOKEN;
    else process.env.TRANSFORM_RUNNER_TOKEN = oldToken;
  });
  t.mock.method(global, 'fetch', async (_url: unknown, options: any) => {
    assert.ok(Buffer.byteLength(options.body) <= MAX_BYTES);
    const body = JSON.parse(options.body);
    assert.equal(body.batch, true);
    assert.ok(body.records.length <= 100);
    return execute(body);
  });
}
const response = (mapped: unknown, runtime = RUNTIME_VERSION) =>
  new Response(JSON.stringify({ mapped, runtime, steps: [] }));

test('250 JavaScript records use three bounded runner calls and only send declared fields', async (t) => {
  const sizes: number[] = [];
  runner(t, (body) => {
    sizes.push(body.records.length);
    assert.ok(!JSON.stringify(body).includes('privateValue'));
    return response(
      Object.fromEntries(
        body.records.map((record: any) => [
          record.id,
          { label: record.rules[0].value.toUpperCase() },
        ]),
      ),
    );
  });
  const records = Array.from({ length: 250 }, (_, i) => ({
    id: String(i),
    attributes: { name: `user ${i}`, secret: 'privateValue' },
  }));
  const result = await new TransformService().evaluateBatch('tenant', 'actor', records, rules);
  assert.deepEqual(sizes, [100, 100, 50]);
  for (let i = 0; i < 250; i++) assert.equal(result[String(i)].label, `USER ${i}`);
});

test('built-in batches run locally without a runner', async (t) => {
  t.mock.method(global, 'fetch', async () => {
    assert.fail('Built-ins must not launch a sandbox');
  });
  const result = await new TransformService().evaluateBatch(
    'tenant',
    'actor',
    [{ id: 'a', attributes: { name: ' alice ' } }],
    [{ ...rules[0], transforms: [{ op: 'trim' }, { op: 'uppercase' }] }],
  );
  assert.equal(result.a.label, 'ALICE');
});

test('large batch inputs split by bytes, preserving all record IDs', async (t) => {
  let calls = 0;
  runner(t, (body) => {
    calls++;
    return response(
      Object.fromEntries(body.records.map((record: any) => [record.id, { label: 'OK' }])),
    );
  });
  const records = Array.from({ length: 50 }, (_, i) => ({
    id: String(i),
    attributes: { name: 'x'.repeat(20000) },
  }));
  const result = await new TransformService().evaluateBatch('tenant', 'actor', records, rules);
  assert.ok(calls > 1);
  assert.equal(Object.keys(result).length, 50);
});

test('large batch outputs split instead of buffering an unbounded response', async (t) => {
  const sizes: number[] = [];
  runner(t, (body) => {
    sizes.push(body.records.length);
    return response(
      Object.fromEntries(
        body.records.map((record: any) => [record.id, { label: 'x'.repeat(10000) }]),
      ),
    );
  });
  const result = await new TransformService().evaluateBatch(
    'tenant',
    'actor',
    Array.from({ length: 50 }, (_, i) => ({ id: String(i), attributes: { name: 'x' } })),
    rules,
  );
  assert.deepEqual(sizes, [50, 25, 25]);
  assert.equal(Object.keys(result).length, 50);
});

test('batch results reject missing records, unexpected attributes and incompatible runtimes', async (t) => {
  let reply = response({});
  runner(t, () => reply);
  const evaluate = () =>
    new TransformService().evaluateBatch(
      'tenant',
      'actor',
      [{ id: 'a', attributes: { name: 'x' } }],
      rules,
    );
  await assert.rejects(evaluate(), /Invalid transform runner batch result/);
  reply = response({ a: { unexpected: 'value' } });
  await assert.rejects(evaluate(), /Invalid transform runner batch result/);
  reply = response({ a: { label: 'x' } }, 'wrong-runtime');
  await assert.rejects(evaluate(), /Invalid transform runner batch result/);
});

test('a temporarily busy batch retries only that runner call', async (t) => {
  let calls = 0;
  runner(t, (body) =>
    ++calls === 1
      ? new Response(JSON.stringify({ error: 'RUNNER_BUSY' }), { status: 429 })
      : response({ [body.records[0].id]: { label: 'OK' } }),
  );
  const result = await new TransformService().evaluateBatch(
    'tenant',
    'actor',
    [{ id: 'a', attributes: { name: 'x' } }],
    rules,
  );
  assert.equal(result.a.label, 'OK');
  assert.equal(calls, 2);
});
