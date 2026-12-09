import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupIdentityAttributes } from '../src/features/identities/identity-presentation.ts';

test('groups visible attributes, preserves false and zero, and handles missing definitions and values', () => {
  const attributes = { secret: 'private', active: false, hours: 0, legacy: 'value' };
  const groups = groupIdentityAttributes(attributes, [
    { key: 'secret', displayName: 'Secret', hidden: true, section: 'Hidden only' },
    { key: 'active', displayName: 'Active', section: ' Employment ' },
    { key: 'hours', displayName: 'Hours', section: 'Employment' },
    { key: 'missing', displayName: 'Missing', section: '  ' },
  ]);
  assert.deepEqual(groups, [
    {
      name: 'General',
      fields: [
        { key: 'legacy', label: 'Legacy', value: 'value' },
        { key: 'missing', label: 'Missing', value: undefined },
      ],
    },
    {
      name: 'Employment',
      fields: [
        { key: 'active', label: 'Active', value: false },
        { key: 'hours', label: 'Hours', value: 0 },
      ],
    },
  ]);
  assert.equal(attributes.secret, 'private');
});

test('empty profiles and profiles with only hidden attributes have no sections', () => {
  assert.deepEqual(groupIdentityAttributes({}, []), []);
  assert.deepEqual(
    groupIdentityAttributes({ secret: 1 }, [
      { key: 'secret', displayName: 'Secret', hidden: true },
    ]),
    [],
  );
});
