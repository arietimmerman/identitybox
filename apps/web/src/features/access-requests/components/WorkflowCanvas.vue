<script setup lang="ts">
import type { WorkflowStep } from '../workflow';
const props = defineProps<{
  steps: WorkflowStep[];
  idPrefix?: string;
  participantNames?: Record<string, string>;
  selected: number;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  select: [index: number];
  insert: [index: number, type: WorkflowStep['type']];
}>();
function insert(index: number, type: WorkflowStep['type'], event?: Event) {
  (event?.currentTarget as HTMLElement | undefined)?.closest('details')?.removeAttribute('open');
  emit('insert', index, type);
}
function conditionLabel(step: WorkflowStep) {
  const condition = step.when;
  if (!condition) return '';
  const form = props.steps.find((s) => s.type === 'form' && s.form.key === condition.form);
  const field =
    form?.type === 'form' ? form.form.fields.find((f) => f.key === condition.field) : undefined;
  const value =
    typeof condition.value === 'boolean' ? (condition.value ? 'Yes' : 'No') : condition.value;
  return `If “${field?.label ?? condition.field}” ${condition.operator === 'equals' ? '=' : '≠'} ${value}`;
}
function personLabel(type: string) {
  return (
    (
      {
        manager: 'Manager',
        targetOwner: 'Access owner',
        subjectOwner: 'Identity owner',
        identity: 'Person',
        workgroup: 'Workgroup',
      } as Record<string, string>
    )[type] || type
  );
}
</script>
<template>
  <div class="flow-canvas" aria-label="Visual workflow">
    <div class="flow-terminal">● Request submitted</div>
    <template v-for="index in steps.length + 1" :key="index">
      <div class="flow-link">
        <details class="flow-insert">
          <summary :aria-label="`Insert step at position ${index}`">＋</summary>
          <div class="flow-insert-menu">
            <button
              v-for="type in ['approval', 'form', 'notification'] as const"
              :key="type"
              type="button"
              :disabled="disabled || steps.length >= 30"
              @click="insert(index - 1, type, $event)"
            >
              {{
                type === 'form'
                  ? 'Request information'
                  : type === 'approval'
                    ? 'Approval'
                    : 'Notification'
              }}
            </button>
          </div>
        </details>
      </div>
      <article
        v-if="steps[index - 1]"
        class="flow-node"
        :class="{ selected: selected === index - 1 }"
      >
        <button
          class="flow-node-main"
          :id="idPrefix ? `${idPrefix}-canvas-${index - 1}` : undefined"
          type="button"
          :disabled="disabled"
          :aria-pressed="selected === index - 1"
          :aria-label="`Configure step ${index}: ${steps[index - 1].type}`"
          @click="$emit('select', index - 1)"
        >
          <span class="flow-number">{{ index }}</span
          ><span
            ><strong>{{
              steps[index - 1].type === 'form'
                ? 'Request information'
                : steps[index - 1].type === 'approval'
                  ? 'Approval'
                  : 'Send notification'
            }}</strong
            ><small v-if="steps[index - 1].when" class="d-block">{{
              conditionLabel(steps[index - 1])
            }}</small></span
          ><span class="ms-auto">↗</span>
        </button>
        <template v-for="step in [steps[index - 1]]">
          <div v-if="step.type === 'approval'" class="flow-branches" :class="step.mode">
            <span v-for="(person, n) in step.approvers" :key="n">{{
              participantNames?.[person.identityId || person.workgroupId || ''] ||
              personLabel(person.type)
            }}</span>
            <small>{{
              step.mode === 'serial'
                ? 'In order · all approve'
                : step.parallelPolicy === 'first'
                  ? 'In parallel · first response'
                  : 'In parallel · all approve'
            }}</small>
          </div>
          <p v-else-if="step.type === 'form'" class="px-3 pb-2 mb-0 small">
            {{ step.form.title }} · {{ step.form.fields.length }}
            {{ step.form.fields.length === 1 ? 'question' : 'questions' }} · Requester
          </p>
          <p v-else class="px-3 pb-2 mb-0 small">{{ step.title || 'Request update' }}</p>
        </template>
      </article>
    </template>
    <div class="flow-terminal">✓ Continue to fulfillment</div>
  </div>
</template>
<style scoped>
.flow-canvas {
  padding: 24px 16px;
  display: flex;
  align-items: center;
  flex-direction: column;
}
.flow-terminal {
  padding: 10px 18px;
  border-radius: 24px;
  background: var(--bs-primary-bg-subtle);
  color: var(--bs-primary-text-emphasis);
  font-size: 0.85rem;
  font-weight: 600;
}
.flow-link {
  height: 48px;
  border-left: 2px solid var(--bs-border-color);
  position: relative;
}
.flow-insert {
  position: absolute;
  top: 10px;
  left: -14px;
  z-index: 2;
}
.flow-insert[open] {
  z-index: 5;
}
.flow-insert summary {
  list-style: none;
  background: var(--bs-body-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: 50%;
  width: 26px;
  height: 26px;
  text-align: center;
  cursor: pointer;
}
.flow-insert-menu {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  top: 100%;
  display: grid;
  min-width: 175px;
  padding: 6px;
  border: 1px solid var(--bs-border-color);
  background: var(--bs-body-bg);
  border-radius: 8px;
  box-shadow: 0 4px 16px #0001;
}
.flow-insert-menu button {
  background: none;
  border: 0;
  text-align: left;
  padding: 8px;
  border-radius: 4px;
}
.flow-insert-menu button:hover {
  background: var(--bs-tertiary-bg);
}
.flow-node {
  width: 100%;
  max-width: 480px;
  background: var(--bs-body-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: 10px;
  box-shadow: 0 3px 8px #00000006;
}
.flow-node.selected {
  border-color: var(--bs-primary);
  box-shadow: 0 0 0 2px var(--bs-primary-bg-subtle);
}
.flow-node-main {
  background: none;
  border: 0;
  width: 100%;
  text-align: left;
  padding: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  color: inherit;
}
.flow-number {
  border-radius: 8px;
  background: var(--bs-tertiary-bg);
  padding: 6px 10px;
  font-size: 0.8rem;
}
.flow-branches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 16px 12px;
}
.flow-branches span {
  background: var(--bs-tertiary-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: 6px;
  padding: 8px;
  font-size: 0.8rem;
  flex: 1;
  text-align: center;
}
.flow-branches.serial {
  flex-direction: column;
}
.flow-branches small {
  width: 100%;
  color: var(--bs-secondary-color);
  font-size: 0.75rem;
}
</style>
