import vm from 'node:vm';
import { evaluateAsync, RUNTIME_VERSION, MAX_BYTES } from './core.ts';

// Only launched in a disposable gVisor container. vm is an API restriction,
// never the security boundary. The external supervisor enforces the deadline.
process.stdout.write('READY\n');
async function evaluatePreparedBatch(records, custom) {
  const mapped = Object.create(null);
  for (const record of records) mapped[record.id] = (await evaluateAsync(record.rules, custom, false)).mapped;
  return mapped;
}
let size = 0;
const chunks = [];
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > MAX_BYTES) process.exit(2);
  chunks.push(chunk);
}
try {
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const deadline = Date.now() + (request.batch ? 20000 : 2000);
  const compiled = new Map();
  const custom = (step, value, inputs) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { const error = new Error('Batch execution timed out'); error.code = 'ERR_SCRIPT_EXECUTION_TIMEOUT'; throw error; }
    const source = `"use strict";
      const __input = JSON.parse(__json);
      ${step.code}
      const __result = transform(__input.value, __input.inputs);
      if (__result && typeof __result.then === "function") throw new Error("Return a synchronous JSON value, not a Promise");
      JSON.stringify(__result, (key, value) => {
        if (value === undefined || typeof value === "function" || typeof value === "symbol" || typeof value === "bigint" || (typeof value === "number" && !Number.isFinite(value))) throw new Error("Return a JSON-compatible value");
        return value;
      });`;
    let script = compiled.get(step.scriptHash ?? step.code);
    if (!script) { script = new vm.Script(source, { filename: 'transform.js' }); compiled.set(step.scriptHash ?? step.code, script); }
    const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
    context.__json = JSON.stringify({ value, inputs });
    const text = script.runInContext(context, {
      timeout: Math.min(2000, remaining), contextCodeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate',
    });
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) throw new Error('Invalid or oversized transform output');
    return JSON.parse(text);
  };
  const result = request.batch ? { mapped: await evaluatePreparedBatch(request.records, custom), steps: [] } : await evaluateAsync(request.rules, custom);
  const output = JSON.stringify({ ...result, runtime: RUNTIME_VERSION });
  if (Buffer.byteLength(output) > MAX_BYTES) throw Object.assign(new Error('Transform output exceeds 256 KiB'), {code:'OUTPUT_LIMIT'});
  process.stdout.write(output);
} catch (error) {
  // Deliberately do not expose arbitrary exception text, which may contain source data.
  const timeout = error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /Script execution timed out/.test(error?.message ?? '');
  const step = /Mapping [A-Za-z][A-Za-z0-9_]*, step [0-9]+/.exec(error?.message ?? '')?.[0];
  process.stdout.write(JSON.stringify({ error: timeout ? 'TIMEOUT' : error?.code === 'OUTPUT_LIMIT' ? 'OUTPUT_LIMIT' : 'TRANSFORM_FAILED', message: (step ? step + ': ' : '') + (timeout ? 'Execution exceeded the transform budget.' : 'Transform failed. Check the script, input type and returned JSON value.') }));
}
