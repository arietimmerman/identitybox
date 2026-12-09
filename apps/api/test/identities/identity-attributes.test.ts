import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateIdentityAttributes } from '../../src/modules/identities/identity-attributes';
import { IdentityAttributeDefinition } from '../../src/modules/identities/identity-configuration.entities';

const definitions: IdentityAttributeDefinition[] = [
  { key: 'department', dataType: 'string', required: true, multiValued: false },
  { key: 'costCenter', dataType: 'number', required: false, multiValued: false },
  { key: 'isEmployee', dataType: 'boolean', required: true, multiValued: false },
  { key: 'skills', dataType: 'string', required: false, multiValued: true },
  { key: 'address', dataType: 'object', required: false, multiValued: false },
] as IdentityAttributeDefinition[];
const valid = {
  department: 'Engineering',
  isEmployee: false,
  costCenter: 0,
  skills: ['SQL', 'TypeScript'],
  address: { country: 'NL', lines: ['Street 1'] },
};

test('customer attributes support typed, nested and multi-valued data', () => {
  assert.doesNotThrow(() => validateIdentityAttributes(valid, definitions));
  assert.doesNotThrow(() =>
    validateIdentityAttributes({ department: 'IT', isEmployee: true, address: null }, definitions),
  );
});
test('customer attribute validation rejects unknown, missing and mistyped values', () => {
  for (const values of [
    { ...valid, unknown: 'x' },
    { ...valid, department: null },
    { ...valid, department: '' },
    { ...valid, isEmployee: 'false' },
    { ...valid, costCenter: Infinity },
    { ...valid, skills: 'SQL' },
    { ...valid, skills: [123] },
    { ...valid, address: [] },
  ]) {
    assert.throws(() => validateIdentityAttributes(values, definitions));
  }
  assert.throws(() => validateIdentityAttributes({}, definitions));
  assert.throws(() =>
    validateIdentityAttributes({ values: [] }, [
      { key: 'values', dataType: 'string', multiValued: true, required: true },
    ]),
  );
});
