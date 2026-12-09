import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectScope } from 'vue';
import { compileExports } from './support/compile-vue.mjs';
const { usePagedQuery, useMutation, useAsyncResource, useDraft } = await compileExports(
  `export { useAsyncResource } from './shared/composables/use-async-resource'; export { useDraft } from './shared/composables/use-draft'; export { usePagedQuery } from './shared/composables/use-paged-query'; export { useMutation } from './shared/composables/use-mutation';`,
);

test('paged queries discard stale responses and responses after disposal', async () => {
  const pending = [],
    scope = effectScope();
  const query = scope.run(() =>
    usePagedQuery({
      limit: 25,
      errorMessage: 'Failed',
      fetch: (offset) => new Promise((resolve) => pending.push({ offset, resolve })),
    }),
  );
  const old = query.load(0),
    latest = query.load(25);
  pending[1].resolve({ items: ['latest'], total: 50, offset: 25, limit: 25 });
  await latest;
  pending[0].resolve({ items: ['old'], total: 50, offset: 0, limit: 25 });
  await old;
  assert.deepEqual(query.items.value, ['latest']);
  const disposed = query.load(0);
  scope.stop();
  pending[2].resolve({ items: ['disposed'], total: 50, offset: 0, limit: 25 });
  await disposed;
  assert.deepEqual(query.items.value, ['latest']);
  assert.equal(query.busy.value, false);
});
test('paged queries recover when deleting the last item makes the current page invalid', async () => {
  const offsets = [],
    scope = effectScope();
  const query = scope.run(() =>
    usePagedQuery({
      limit: 25,
      errorMessage: 'Failed',
      fetch: async (offset) => {
        offsets.push(offset);
        return { items: offset ? [] : ['remaining'], total: 1, offset, limit: 25 };
      },
    }),
  );
  await query.load(25);
  assert.deepEqual(offsets, [25, 0]);
  assert.equal(query.offset.value, 0);
  assert.deepEqual(query.items.value, ['remaining']);
  scope.stop();
});
test('mutations prevent duplicate writes and release the busy state on failure', async () => {
  const mutation = useMutation('Failed');
  let reject;
  const first = mutation.run(
    () =>
      new Promise((_, failure) => {
        reject = failure;
      }),
  );
  assert.equal(
    await mutation.run(() => {
      throw Error('must not run');
    }),
    false,
  );
  reject(Error('Version conflict'));
  assert.equal(await first, false);
  assert.equal(mutation.error.value, 'Version conflict');
  assert.equal(mutation.busy.value, false);
  assert.equal(await mutation.run(async () => {}), true);
  assert.equal(mutation.error.value, '');
});

test('resources ignore superseded errors, invalidation and disposal', async () => {
  const scope = effectScope();
  const resource = scope.run(() => useAsyncResource('Failed'));
  let rejectOld, resolveLater;
  const old = resource.load(
    () =>
      new Promise((resolve, reject) => {
        rejectOld = reject;
      }),
  );
  await resource.load(async () => 'latest');
  rejectOld(Error('Old failure'));
  await old;
  assert.equal(resource.data.value, 'latest');
  assert.equal(resource.error.value, '');
  const pending = resource.load(
    () =>
      new Promise((resolve) => {
        resolveLater = resolve;
      }),
  );
  resource.invalidate();
  resolveLater('invalid');
  assert.equal(await pending, undefined);
  assert.equal(resource.data.value, 'latest');
  const disposed = resource.load(
    () =>
      new Promise((resolve) => {
        resolveLater = resolve;
      }),
  );
  scope.stop();
  resolveLater('disposed');
  assert.equal(await disposed, undefined);
  assert.equal(resource.data.value, 'latest');
  assert.equal(resource.busy.value, false);
  let called = false;
  await resource.load(async () => {
    called = true;
  });
  assert.equal(called, false);
});
test('resource failures retain data and quiet refreshes do not block the view', async () => {
  const scope = effectScope(),
    resource = scope.run(() => useAsyncResource('Failed'));
  await resource.load(async () => 'current');
  await resource.load(async () => {
    throw Error('Offline');
  });
  assert.equal(resource.error.value, 'Offline');
  assert.equal(resource.data.value, 'current');
  let resolve;
  const refresh = resource.load(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
    true,
  );
  assert.equal(resource.busy.value, false);
  resolve('refreshed');
  await refresh;
  assert.equal(resource.data.value, 'refreshed');
  assert.equal(resource.error.value, '');
  scope.stop();
});
test('draft baselines retain caller projections and restore without aliasing saved state', async () => {
  const { ref } = await import('vue');
  const value = ref({ name: 'saved', items: [1] });
  const draft = useDraft(() => JSON.stringify(value.value));
  draft.remember();
  value.value.items.push(2);
  assert.equal(draft.dirty.value, true);
  draft.restore((restored) => {
    value.value = restored;
  });
  assert.equal(draft.dirty.value, false);
  assert.deepEqual(value.value.items, [1]);
});
