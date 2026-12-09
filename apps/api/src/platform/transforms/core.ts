/** Dependency-free transform operations, shared by the API and isolated runtime. */
export const RUNTIME_VERSION = 'identitybox-js-v1';

export const MAX_BYTES = 256 * 1024;

export type Transform = {
  op:
    | 'trim'
    | 'lowercase'
    | 'uppercase'
    | 'number'
    | 'boolean'
    | 'text'
    | 'split'
    | 'join'
    | 'static'
    | 'default'
    | 'replace'
    | 'prefix'
    | 'suffix'
    | 'unique'
    | 'filterEmpty'
    | 'lookup'
    | 'joinFields'
    | 'javascript';
  value?: string;
  search?: string;
  fields?: string[];
  entries?: { from: string; to: string }[];
  code?: string;
  runtime?: string;
  scriptHash?: string;
};

export type AttributeMapping = {
  /** Used only by outgoing attribute sync configuration; stripped before evaluation. */
  enabled?: boolean;
  target: string;
  sourcePath?: string[];
  inputs?: { name: string; sourcePath: string[] }[];
  transforms: Transform[];
  missing: 'skip' | 'clear' | 'error';
};

export type RefreshRule = Omit<AttributeMapping, 'sourcePath'> & {
  sourcePath?: string[];
  applicationId?: string;
};

export type PreparedRule = {
  target: string;
  value: unknown;
  inputs: Record<string, unknown>;
  transforms: Transform[];
  missing: AttributeMapping['missing'];
};

export type Trace = {
  target: string;
  source: number;
  step: number;
  op: string;
  input: unknown;
  output: unknown;
};

export type Evaluation = { mapped: Record<string, unknown>; steps: Trace[] };

export const unsafe = new Set(['__proto__', 'prototype', 'constructor']);

export const ops = [
  'trim',
  'lowercase',
  'uppercase',
  'number',
  'boolean',
  'text',
  'split',
  'join',
  'static',
  'default',
  'replace',
  'prefix',
  'suffix',
  'unique',
  'filterEmpty',
  'lookup',
  'joinFields',
  'javascript',
];

export function fail(message: string): never {
  throw new Error(message);
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function allowed(value: Record<string, unknown>, names: string[]) {
  if (Object.keys(value).some((name) => !names.includes(name)))
    fail('Unsupported transform configuration field');
}

export function name(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,119}$/.test(value) && !unsafe.has(value)
  );
}

export function path(value: unknown) {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > 16 ||
    value.some((s) => typeof s !== 'string' || !s.length || s.length > 200 || unsafe.has(s))
  )
    fail('Source path must contain safe property names');
}

export function validateTransforms(value: unknown): asserts value is Transform[] {
  if (!Array.isArray(value) || value.length > 10)
    fail('At most 10 transformation steps are allowed');
  for (const step of value) {
    if (!record(step) || typeof step.op !== 'string' || !ops.includes(step.op))
      fail('Unsupported transform');
    const extra: Record<string, string[]> = {
      javascript: ['code', 'runtime', 'scriptHash'],
      replace: ['search', 'value'],
      joinFields: ['fields', 'value'],
      lookup: ['entries'],
    };
    const valueOps = ['split', 'join', 'static', 'default', 'prefix', 'suffix'];
    allowed(step, ['op', ...(extra[step.op] ?? (valueOps.includes(step.op) ? ['value'] : []))]);
    if (step.value !== undefined && (typeof step.value !== 'string' || step.value.length > 1000))
      fail('Invalid transform value');
    if (valueOps.includes(step.op) || ['replace', 'joinFields'].includes(step.op)) {
      if (
        typeof step.value !== 'string' ||
        step.value.length > 1000 ||
        (step.op === 'split' && !step.value)
      )
        fail('Transform requires a value');
    }
    if (
      step.op === 'replace' &&
      (typeof step.search !== 'string' || !step.search || step.search.length > 1000)
    )
      fail('Replace requires literal text to find');
    if (
      step.op === 'joinFields' &&
      (!Array.isArray(step.fields) ||
        !step.fields.length ||
        step.fields.length > 16 ||
        step.fields.some((field) => !name(field)))
    )
      fail('Choose named inputs to join');
    if (step.op === 'lookup') {
      if (!Array.isArray(step.entries) || step.entries.length > 100)
        fail('Lookup supports at most 100 entries');
      const seen = new Set();
      for (const entry of step.entries) {
        if (!record(entry)) fail('Invalid lookup entry');
        allowed(entry, ['from', 'to']);
        if (
          typeof entry.from !== 'string' ||
          typeof entry.to !== 'string' ||
          entry.from.length > 1000 ||
          entry.to.length > 1000 ||
          seen.has(entry.from)
        )
          fail('Lookup keys must be unique text values');
        seen.add(entry.from);
      }
    }
    if (step.op === 'javascript') {
      if (
        typeof step.code !== 'string' ||
        !step.code.trim() ||
        new TextEncoder().encode(step.code).length > 32768
      )
        fail('JavaScript must contain at most 32 KiB');
      if (step.runtime !== RUNTIME_VERSION) fail('Unsupported JavaScript runtime version');
      if (
        step.scriptHash !== undefined &&
        (typeof step.scriptHash !== 'string' || !/^[a-f0-9]{64}$/.test(step.scriptHash))
      )
        fail('Invalid script hash');
    }
  }
}

export function validateRules(
  value: unknown,
  automaticInputs = false,
): asserts value is AttributeMapping[] {
  if (!Array.isArray(value) || value.length > 100)
    fail('Mappings must be an array of at most 100 rules');
  const seen = new Set();
  for (const rule of value) {
    if (!record(rule)) fail('Invalid mapping');
    allowed(rule, ['target', 'sourcePath', 'inputs', 'transforms', 'missing']);
    if (!name(rule.target)) fail('Invalid mapping target');
    if (rule.sourcePath !== undefined) path(rule.sourcePath);
    const key = JSON.stringify([rule.target, rule.sourcePath ?? null]);
    if (seen.has(key)) fail('Mapping targets must have unique source paths');
    seen.add(key);
    if (!['skip', 'clear', 'error'].includes(String(rule.missing)))
      fail('Choose a missing-value policy');
    const inputNames = new Set();
    if (rule.inputs !== undefined) {
      if (!Array.isArray(rule.inputs) || rule.inputs.length > 16)
        fail('At most 16 named inputs are allowed');
      for (const input of rule.inputs) {
        if (!record(input)) fail('Invalid named input');
        allowed(input, ['name', 'sourcePath']);
        if (!name(input.name) || inputNames.has(input.name))
          fail('Input names must be safe and unique');
        inputNames.add(input.name);
        path(input.sourcePath);
      }
    }
    validateTransforms(rule.transforms);
    for (const step of rule.transforms)
      if (
        !automaticInputs &&
        step.op === 'joinFields' &&
        step.fields!.some((field) => !inputNames.has(field))
      )
        fail('Join fields must reference configured inputs');
  }
}

export function validateRefreshRules(value: unknown): asserts value is RefreshRule[] {
  if (!Array.isArray(value) || value.length > 100)
    fail('Refresh plan must contain at most 100 rules');
  const seen = new Set<string>();
  for (const raw of value) {
    if (!record(raw)) fail('Invalid refresh rule');
    allowed(raw, ['target', 'sourcePath', 'inputs', 'transforms', 'missing', 'applicationId']);
    if (raw.sourcePath === undefined) {
      const synthetic = {
        target: raw.target,
        sourcePath: ['__identity_attributes__'],
        inputs: raw.inputs,
        transforms: raw.transforms,
        missing: raw.missing,
      };
      validateRules([synthetic]);
    } else {
      path(raw.sourcePath);
      validateRules([
        {
          target: raw.target,
          sourcePath: raw.sourcePath,
          inputs: raw.inputs,
          transforms: raw.transforms,
          missing: raw.missing,
        },
      ]);
    }
    if (
      raw.applicationId !== undefined &&
      (typeof raw.applicationId !== 'string' || !/^[a-f0-9-]{36}$/i.test(raw.applicationId))
    )
      fail('Invalid refresh source application');
    const key = String(raw.target);
    if (seen.has(key)) fail('Refresh targets must be unique and ordered');
    seen.add(key);
  }
}

export function jsonValue(value: unknown, depth = 0): void {
  if (depth > 32) fail('Value exceeds maximum nesting depth');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    for (const item of value) jsonValue(item, depth + 1);
    return;
  }
  if (record(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (unsafe.has(key)) fail('Unsafe output property');
      jsonValue(item, depth + 1);
    }
    return;
  }
  fail('Transforms must return JSON-compatible values');
}

export function boundedJson(value: unknown) {
  jsonValue(value);
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).length > MAX_BYTES)
    fail('Transform input or output exceeds 256 KiB');
  return text;
}

export function readPath(attributes: Record<string, unknown>, segments: string[]) {
  let value: unknown = attributes;
  for (const segment of segments)
    value =
      value !== null && typeof value === 'object' && Object.hasOwn(value, segment)
        ? (value as Record<string, unknown>)[segment]
        : null;
  return value ?? null;
}

export function prepareRules(
  attributes: Record<string, unknown>,
  rules: AttributeMapping[],
  automaticInputs?: Record<string, unknown>,
): PreparedRule[] {
  validateRules(rules, automaticInputs !== undefined);
  const prepared = rules.map((rule) => ({
    target: rule.target,
    value: rule.sourcePath ? readPath(attributes, rule.sourcePath) : null,
    inputs: {
      ...automaticInputs,
      ...Object.fromEntries(
        (rule.inputs ?? []).map((input) => [input.name, readPath(attributes, input.sourcePath)]),
      ),
    },
    transforms: rule.transforms,
    missing: rule.missing,
  }));
  boundedJson(prepared);
  return prepared;
}

export function prepareRefreshRule(
  attributes: Record<string, unknown>,
  rule: RefreshRule,
  identityAttributes = attributes,
): PreparedRule {
  const prepared = {
    target: rule.target,
    value: rule.sourcePath ? readPath(attributes, rule.sourcePath) : null,
    inputs: Object.fromEntries(
      (rule.inputs ?? []).map((input) => [
        input.name,
        readPath(rule.applicationId ? attributes : identityAttributes, input.sourcePath),
      ]),
    ),
    transforms: rule.transforms,
    missing: rule.missing,
  };
  boundedJson([prepared]);
  return prepared;
}

export function builtin(value: unknown, step: Transform, inputs: Record<string, unknown>): unknown {
  if (step.op === 'javascript') fail('Custom JavaScript requires the isolated transform runner');
  if (step.op === 'static') return step.value!;
  if (step.op === 'default')
    return value === null || value === undefined || value === '' ? step.value : value;
  if (step.op === 'joinFields') {
    const values = step
      .fields!.map((field) => inputs[field])
      .filter((item) => item !== null && item !== undefined && item !== '');
    if (values.some((item) => !['string', 'number', 'boolean'].includes(typeof item)))
      fail('Join fields requires scalar input values');
    return values.join(step.value);
  }
  if (value === null || value === undefined) return null;
  if (step.op === 'text') {
    if (!['string', 'number', 'boolean'].includes(typeof value))
      fail('Text conversion requires a scalar value');
    return String(value);
  }
  if (step.op === 'unique') {
    if (!Array.isArray(value)) fail('Remove duplicates requires a list');
    const seen = new Set();
    return value.filter((item) => {
      const key = JSON.stringify(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (step.op === 'filterEmpty') {
    if (!Array.isArray(value)) fail('Filter empty requires a list');
    return value.filter(
      (item) => item !== null && item !== '' && !(typeof item === 'string' && !item.trim()),
    );
  }
  if (step.op === 'join') {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
      fail('Join requires a list of strings');
    return value.join(step.value);
  }
  if (step.op === 'number' && typeof value === 'number' && Number.isFinite(value)) return value;
  if (step.op === 'boolean' && typeof value === 'boolean') return value;
  if (typeof value !== 'string') fail(step.op + ' requires a string');
  switch (step.op) {
    case 'trim':
      return value.trim();
    case 'lowercase':
      return value.toLowerCase();
    case 'uppercase':
      return value.toUpperCase();
    case 'split':
      return value.split(step.value!);
    case 'number':
      if (!value.trim() || !Number.isFinite(Number(value))) fail('Invalid number');
      return Number(value);
    case 'boolean':
      if (!['true', 'false'].includes(value.toLowerCase())) fail('Expected true or false');
      return value.toLowerCase() === 'true';
    case 'replace':
      if (value.length * Math.max(1, step.value!.length) > MAX_BYTES)
        fail('Replacement may exceed output limit');
      return value.replaceAll(step.search!, step.value!);
    case 'prefix':
      return step.value! + value;
    case 'suffix':
      return value + step.value!;
    case 'lookup':
      return step.entries!.find((entry) => entry.from === value)?.to ?? value;
    default:
      fail('Unsupported transform');
  }
}

export function validatePrepared(value: unknown): asserts value is PreparedRule[] {
  if (!Array.isArray(value) || value.length > 100) fail('Invalid prepared pipeline');
  for (const rule of value) {
    if (!record(rule)) fail('Invalid prepared rule');
    allowed(rule, ['target', 'value', 'inputs', 'transforms', 'missing']);
    if (
      !name(rule.target) ||
      !record(rule.inputs) ||
      Object.keys(rule.inputs).some((key) => !name(key))
    )
      fail('Invalid prepared input');
    if (!['skip', 'clear', 'error'].includes(String(rule.missing))) fail('Invalid missing policy');
    validateTransforms(rule.transforms);
  }
  boundedJson(value);
}

export function resolve(result: Record<string, unknown>, rule: PreparedRule, value: unknown) {
  if (value === null || value === undefined) {
    if (rule.missing === 'skip') return;
    if (rule.missing === 'error') fail('Mapping ' + rule.target + ': source attribute is missing');
    value = null;
  }
  result[rule.target] = value;
}

export function evaluateSync(prepared: PreparedRule[]): Evaluation {
  validatePrepared(prepared);
  const result: Evaluation = { mapped: {}, steps: [] };
  prepared.forEach((rule, source) => {
    if (Object.hasOwn(result.mapped, rule.target)) return;
    let value = rule.value;
    rule.transforms.forEach((step, index) => {
      const input = value;
      try {
        value = builtin(value, step, rule.inputs);
        boundedJson(value);
      } catch (error) {
        fail('Mapping ' + rule.target + ', step ' + (index + 1) + ': ' + (error as Error).message);
      }
      result.steps.push({
        target: rule.target,
        source,
        step: index + 1,
        op: step.op,
        input,
        output: value,
      });
      boundedJson(result);
    });
    resolve(result.mapped, rule, value);
  });
  boundedJson(result);
  return result;
}

export async function evaluateAsync(
  prepared: PreparedRule[],
  custom: (step: Transform, value: unknown, inputs: Record<string, unknown>) => unknown,
  trace = true,
): Promise<Evaluation> {
  validatePrepared(prepared);
  const result: Evaluation = { mapped: {}, steps: [] };
  for (const [source, rule] of prepared.entries()) {
    if (Object.hasOwn(result.mapped, rule.target)) continue;
    let value = rule.value;
    for (const [index, step] of rule.transforms.entries()) {
      const input = value;
      try {
        value =
          step.op === 'javascript'
            ? custom(step, value, rule.inputs)
            : builtin(value, step, rule.inputs);
        boundedJson(value);
      } catch (error) {
        fail('Mapping ' + rule.target + ', step ' + (index + 1) + ': ' + (error as Error).message);
      }
      if (trace)
        result.steps.push({
          target: rule.target,
          source,
          step: index + 1,
          op: step.op,
          input,
          output: value,
        });
      boundedJson(result);
    }
    resolve(result.mapped, rule, value);
  }
  boundedJson(result);
  return result;
}

/** Evaluate independent records without retaining per-step traces. */
export async function evaluateBatch(
  records: { id: string; attributes: Record<string, unknown> }[],
  rules: AttributeMapping[],
  custom: (step: Transform, value: unknown, inputs: Record<string, unknown>) => unknown,
): Promise<Record<string, Record<string, unknown>>> {
  validateRules(rules);
  const compiled = new Map<string, Transform>();
  for (const rule of rules)
    for (const step of rule.transforms)
      if (step.op === 'javascript') {
        const key = step.scriptHash ?? step.code!;
        if (!compiled.has(key)) compiled.set(key, step);
      }
  const results: Record<string, Record<string, unknown>> = Object.create(null);
  for (const record of records) {
    const prepared = prepareRules(record.attributes, rules);
    const mapped: Record<string, unknown> = Object.create(null);
    for (const rule of prepared) {
      if (Object.hasOwn(mapped, rule.target)) continue;
      let value = rule.value;
      for (const step of rule.transforms) {
        try {
          value =
            step.op === 'javascript'
              ? custom(compiled.get(step.scriptHash ?? step.code!)!, value, rule.inputs)
              : builtin(value, step, rule.inputs);
          boundedJson(value);
        } catch {
          fail('Transform failed');
        }
      }
      if (value === null || value === undefined) {
        if (rule.missing === 'error') fail('Transform failed');
        if (rule.missing === 'skip') continue;
        value = null;
      }
      mapped[rule.target] = value;
    }
    results[record.id] = mapped;
  }
  boundedJson(results);
  return results;
}
