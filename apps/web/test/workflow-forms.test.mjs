import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, nextTick, reactive } from 'vue';
import { compile } from './support/compile-vue.mjs';
import { element, renderer, flatten } from './support/vue-host.mjs';
const Fields = await compile('features/access-requests/components/WorkflowFormFields.vue');
const Canvas = await compile('features/access-requests/components/WorkflowCanvas.vue');

test('form controls emit immutable, typed answers including false and zero', async () => {
  const state = reactive({ answers: {} });
  const root = element('root');
  const form = {
    key: 'context',
    title: 'Context',
    fields: [
      { key: 'reason', label: 'Reason', type: 'textarea', required: true },
      { key: 'sensitive', label: 'Sensitive', type: 'checkbox', required: true },
      { key: 'days', label: 'Days', type: 'number' },
      { key: 'team', label: 'Team', type: 'select', options: ['Finance'] },
    ],
  };
  const app = renderer.createApp({
    render: () =>
      h(Fields, {
        form,
        modelValue: state.answers,
        'onUpdate:modelValue': (value) => {
          state.answers = value;
        },
      }),
  });
  app.mount(root);
  const original = state.answers;
  flatten(root)
    .find((n) => n.tag === 'textarea')
    .props.onInput({ target: { value: 'Project Atlas' } });
  await nextTick();
  const selects = flatten(root).filter((n) => n.tag === 'select');
  selects[0].props.onChange({ target: { value: 'false' } });
  await nextTick();
  flatten(root)
    .find((n) => n.tag === 'input')
    .props.onInput({ target: { value: '0' } });
  await nextTick();
  selects[1].props.onInput({ target: { value: 'Finance' } });
  await nextTick();
  assert.deepEqual(state.answers, {
    reason: 'Project Atlas',
    sensitive: false,
    days: 0,
    team: 'Finance',
  });
  assert.deepEqual(original, {});
  app.unmount();
});

test('canvas displays serial and parallel lanes and emits insertion positions', async () => {
  const root = element('root'),
    events = [];
  const steps = [
    { type: 'approval', mode: 'serial', approvers: [{ type: 'manager' }, { type: 'targetOwner' }] },
    {
      type: 'approval',
      mode: 'parallel',
      parallelPolicy: 'all',
      approvers: [{ type: 'manager' }, { type: 'targetOwner' }],
    },
  ];
  const app = renderer.createApp({
    render: () => h(Canvas, { steps, selected: 0, onInsert: (...args) => events.push(args) }),
  });
  app.mount(root);
  assert.match(root.textContent, /In order · all approve/);
  assert.match(root.textContent, /In parallel · all approve/);
  const inserts = flatten(root).filter(
    (n) => n.tag === 'button' && n.textContent === 'Request information',
  );
  assert.equal(inserts.length, 3);
  inserts[1].props.onClick();
  assert.deepEqual(events, [[1, 'form']]);
  app.unmount();
});

test('variable picker inserts an earlier answer without changing surrounding text', async () => {
  const TextEditor = await compile('features/access-requests/components/WorkflowTextEditor.vue');
  const state = reactive({ value: 'Purpose: ' });
  const root = element('root');
  const app = renderer.createApp({
    render: () =>
      h(TextEditor, {
        label: 'Message',
        multiline: true,
        modelValue: state.value,
        variables: [{ path: 'forms.context.reason', label: 'Project · Reason', type: 'textarea' }],
        'onUpdate:modelValue': (value) => {
          state.value = value;
        },
      }),
  });
  app.mount(root);
  const input = flatten(root).find((node) => node.tag === 'textarea');
  input.selectionStart = input.selectionEnd = 9;
  input.focus = () => {};
  input.setSelectionRange = () => {};
  await flatten(root)
    .find((node) => node.tag === 'select')
    .props.onChange({ target: { value: 'forms.context.reason' } });
  assert.equal(state.value, 'Purpose: {{forms.context.reason}}');
  app.unmount();
});
