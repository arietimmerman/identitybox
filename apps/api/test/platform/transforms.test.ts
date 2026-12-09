import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mapAttributes,
  validateMappings,
  stampMappings,
} from '../../src/modules/applications/connectors/config';
import {
  AttributeMapping,
  evaluateSync,
  prepareRefreshRule,
  prepareRules,
  RUNTIME_VERSION,
} from '../../src/platform/transforms/core';
import { TransformService } from '../../src/platform/transforms/service';

const base: AttributeMapping = {
  target: 'label',
  sourcePath: ['name'],
  transforms: [],
  missing: 'skip',
};
test('static values replace any input and seed source-free mapping pipelines', () => {
  const rule: AttributeMapping = {
    target: 'label',
    transforms: [{ op: 'static', value: ' Fixed ' }, { op: 'trim' }],
    missing: 'error',
  };
  const saved = JSON.parse(JSON.stringify(rule));
  assert.equal(mapAttributes({}, [saved]).label, 'Fixed');
  assert.equal(evaluateSync([prepareRefreshRule({}, saved)]).mapped.label, 'Fixed');
  for (const name of [null, '', 'existing', false, 0, { nested: true }]) {
    const result = evaluateSync(prepareRules({ name }, [{ ...rule, sourcePath: ['name'] }]));
    assert.equal(result.mapped.label, 'Fixed');
    assert.deepEqual(result.steps[0].input, name);
    assert.equal(result.steps[0].output, ' Fixed ');
  }
  for (const [value, op, expected] of [
    ['false', 'boolean', false],
    ['0', 'number', 0],
  ] as const) {
    assert.equal(
      mapAttributes({}, [{ ...rule, transforms: [{ op: 'static', value }, { op }] }]).label,
      expected,
    );
  }
  assert.equal(
    mapAttributes({}, [{ ...rule, transforms: [{ op: 'static', value: '' }] }]).label,
    '',
  );
  for (const value of [undefined, null, 123, 'x'.repeat(1001)]) {
    assert.throws(
      () => validateMappings([{ ...rule, transforms: [{ op: 'static', value }] }]),
      /value/,
    );
  }
});
test('source-free refresh rules read identity attributes and can chain later values', () => {
  const first = prepareRefreshRule(
    {},
    {
      target: 'normalized',
      inputs: [{ name: 'name', sourcePath: ['name'] }],
      transforms: [
        { op: 'joinFields', fields: ['name'], value: '' },
        { op: 'trim' },
        { op: 'lowercase' },
      ],
      missing: 'skip',
    },
    { name: ' ALICE ' },
  );
  assert.equal(evaluateSync([first]).mapped.normalized, 'alice');
  const second = prepareRefreshRule(
    { normalized: 'alice' },
    {
      target: 'label',
      sourcePath: ['normalized'],
      transforms: [{ op: 'prefix', value: 'User: ' }],
      missing: 'skip',
    },
  );
  assert.equal(evaluateSync([second]).mapped.label, 'User: alice');
});
test('source-free provisioning mappings combine identity attributes after serialization', () => {
  const rules: AttributeMapping[] = [
    {
      target: 'displayName',
      missing: 'error',
      inputs: [
        { name: 'first', sourcePath: ['identity', 'attributes', 'given/name'] },
        { name: 'last', sourcePath: ['identity', 'attributes', 'surname'] },
      ],
      transforms: [
        { op: 'joinFields', fields: ['first', 'last'], value: ' ' },
        { op: 'uppercase' },
      ],
    },
  ];
  const prepared = prepareRules(
    { identity: { attributes: { 'given/name': 'Alice', surname: 'Smith' } } },
    JSON.parse(JSON.stringify(rules)),
  );
  assert.equal(prepared[0].value, null);
  assert.equal(evaluateSync(prepared).mapped.displayName, 'ALICE SMITH');
  assert.equal(
    mapAttributes({}, [
      {
        target: 'enabled',
        missing: 'error',
        transforms: [{ op: 'default', value: 'true' }, { op: 'boolean' }],
      },
    ]).enabled,
    true,
  );
  assert.throws(
    () => mapAttributes({}, [{ target: 'name', missing: 'error', transforms: [] }]),
    /missing/,
  );
  assert.throws(() => validateMappings([{ ...rules[0], sourcePath: [] }]), /Source path/);
});
test('named inputs combine fields independently of fallback sources with traceable intermediate values', () => {
  const rule: AttributeMapping = {
    ...base,
    inputs: [
      { name: 'first', sourcePath: ['profile', 'first'] },
      { name: 'last', sourcePath: ['last'] },
    ],
    transforms: [
      { op: 'joinFields', fields: ['first', 'last'], value: ' ' },
      { op: 'trim' },
      { op: 'lowercase' },
    ],
  };
  const result = evaluateSync(
    prepareRules({ name: 'ignored', profile: { first: 'ALICE' }, last: 'SMITH' }, [rule]),
  );
  assert.equal(result.mapped.label, 'alice smith');
  assert.equal(result.steps[0].input, 'ignored');
  assert.equal(result.steps[0].output, 'ALICE SMITH');
  assert.equal(result.steps[2].output, 'alice smith');
});
test('list, lookup and literal text operations have explicit types and safe replacement semantics', () => {
  assert.equal(
    mapAttributes({ name: ' A,,A,B ' }, [
      {
        ...base,
        transforms: [
          { op: 'trim' },
          { op: 'split', value: ',' },
          { op: 'filterEmpty' },
          { op: 'unique' },
          { op: 'join', value: ' / ' },
        ],
      },
    ]).label,
    'A / B',
  );
  assert.equal(
    mapAttributes({ name: 'a.b' }, [
      {
        ...base,
        transforms: [
          { op: 'replace', search: '.', value: '-' },
          { op: 'prefix', value: '[' },
          { op: 'suffix', value: ']' },
        ],
      },
    ]).label,
    '[a-b]',
  );
  assert.equal(
    mapAttributes({ name: 'eng' }, [
      { ...base, transforms: [{ op: 'lookup', entries: [{ from: 'eng', to: 'Engineering' }] }] },
    ]).label,
    'Engineering',
  );
  assert.equal(
    mapAttributes({ name: false }, [{ ...base, transforms: [{ op: 'text' }] }]).label,
    'false',
  );
  assert.throws(
    () => mapAttributes({ name: {} }, [{ ...base, transforms: [{ op: 'text' }] }]),
    /scalar/,
  );
  assert.throws(
    () =>
      mapAttributes({ name: 'x'.repeat(1000) }, [
        { ...base, transforms: [{ op: 'replace', search: 'x', value: 'x'.repeat(1000) }] },
      ]),
    /limit/,
  );
});
test('invalid named inputs, missing references and executable configuration are rejected', () => {
  assert.throws(
    () => validateMappings([{ ...base, inputs: [{ name: '__proto__', sourcePath: ['x'] }] }]),
    /safe/,
  );
  assert.throws(
    () =>
      validateMappings([
        {
          ...base,
          inputs: [
            { name: 'x', sourcePath: ['a'] },
            { name: 'x', sourcePath: ['b'] },
          ],
        },
      ]),
    /unique/,
  );
  assert.throws(
    () =>
      validateMappings([
        { ...base, transforms: [{ op: 'joinFields', fields: ['absent'], value: ' ' }] },
      ]),
    /configured/,
  );
  assert.throws(
    () =>
      validateMappings([
        { ...base, transforms: [{ op: 'javascript', code: 'x', runtime: 'other' }] },
      ]),
    /runtime/,
  );
  assert.throws(
    () =>
      validateMappings([
        {
          ...base,
          transforms: [{ op: 'javascript', code: 'x'.repeat(32769), runtime: RUNTIME_VERSION }],
        },
      ]),
    /32 KiB/,
  );
  assert.throws(
    () =>
      validateMappings([
        { ...base, transforms: [{ op: 'replace', search: 'x', value: 'y', regex: true }] },
      ]),
    /Unsupported/,
  );
});
test('custom scripts are fingerprinted and never evaluated in the API process', async () => {
  const rule: AttributeMapping = {
    ...base,
    transforms: [
      {
        op: 'javascript',
        code: 'function transform() { while (true) {} }',
        runtime: RUNTIME_VERSION,
      },
    ],
  };
  stampMappings([rule]);
  assert.match(rule.transforms[0].scriptHash!, /^[a-f0-9]{64}$/);
  assert.throws(() => mapAttributes({ name: 'x' }, [rule]), /isolated/);
  const previous = process.env.TRANSFORM_RUNNER_URL;
  delete process.env.TRANSFORM_RUNNER_URL;
  try {
    await assert.rejects(
      new TransformService().evaluate('tenant', 'actor', { name: 'x' }, [rule]),
      /isolated transform runner/,
    );
  } finally {
    if (previous) process.env.TRANSFORM_RUNNER_URL = previous;
  }
});

test('runner client sends only declared inputs, authenticates, validates results and reports limits', async () => {
  const { createServer } = await import('node:http');
  const { randomUUID } = await import('node:crypto');
  const requests: any[] = [];
  let response: unknown = { mapped: { label: 'joined' }, steps: [], runtime: RUNTIME_VERSION },
    status = 200;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ body: JSON.parse(body), authorization: req.headers.authorization });
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(response));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const oldUrl = process.env.TRANSFORM_RUNNER_URL,
    oldToken = process.env.TRANSFORM_RUNNER_TOKEN;
  process.env.TRANSFORM_RUNNER_URL =
    'http://127.0.0.1:' + (server.address() as { port: number }).port;
  process.env.TRANSFORM_RUNNER_TOKEN = 'test-token-'.repeat(8);
  const service = new TransformService();
  const rule: AttributeMapping = {
    ...base,
    inputs: [{ name: 'surname', sourcePath: ['surname'] }],
    transforms: [
      {
        op: 'javascript',
        code: 'function transform(value, inputs) { return value + inputs.surname; }',
        runtime: RUNTIME_VERSION,
      },
    ],
  };
  const evaluate = () =>
    service.evaluate(
      randomUUID(),
      'admin',
      { name: 'Alice', surname: 'Smith', privateField: 'never send' },
      [rule],
    );
  try {
    assert.equal((await evaluate()).mapped.label, 'joined');
    assert.equal(requests[0].authorization, 'Bearer ' + process.env.TRANSFORM_RUNNER_TOKEN);
    assert.deepEqual(requests[0].body.rules[0].inputs, { surname: 'Smith' });
    assert.ok(!JSON.stringify(requests[0]).includes('never send'));
    status = 408;
    response = { error: 'TIMEOUT' };
    await assert.rejects(evaluate(), /2-second/);
    status = 429;
    response = { error: 'RUNNER_BUSY' };
    await assert.rejects(evaluate(), /busy/);
    status = 422;
    response = { error: 'TRANSFORM_FAILED', step: 'Mapping label, step 1:' };
    await assert.rejects(evaluate(), /step 1/);
    status = 200;
    response = { mapped: { unexpected: 'injected' }, steps: [], runtime: RUNTIME_VERSION };
    await assert.rejects(evaluate(), /Invalid transform runner/);
    response = { mapped: { label: 'x'.repeat(300000) }, steps: [], runtime: RUNTIME_VERSION };
    await assert.rejects(evaluate(), /exceeds/);
  } finally {
    if (oldUrl === undefined) delete process.env.TRANSFORM_RUNNER_URL;
    else process.env.TRANSFORM_RUNNER_URL = oldUrl;
    if (oldToken === undefined) delete process.env.TRANSFORM_RUNNER_TOKEN;
    else process.env.TRANSFORM_RUNNER_TOKEN = oldToken;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('batch transforms retain record order and return mapped values without traces', async () => {
  const { evaluateBatch } = await import('../../src/platform/transforms/core');
  const rules: AttributeMapping[] = [{ ...base, transforms: [{ op: 'trim' }] }];
  const result = await evaluateBatch(
    [
      { id: '0', attributes: { name: ' A ' } },
      { id: '1', attributes: { name: 'B' } },
    ],
    rules,
    () => null,
  );
  assert.equal(Object.getPrototypeOf(result), null);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { 0: { label: 'A' }, 1: { label: 'B' } });
});
