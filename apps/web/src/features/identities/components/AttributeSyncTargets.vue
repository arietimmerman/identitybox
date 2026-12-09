<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import { computed, ref } from 'vue';
import type { AttributeSyncPolicy } from '../../../../../api/src/contracts/provisioning-policies';
import type { ApiRequest } from '../../../shared/api/api-client';
import AttributeMappingCard from '../../../shared/components/AttributeMappingCard.vue';
import AttributeSyncTargetEditor from './AttributeSyncTargetEditor.vue';
const props = defineProps<{
  request: ApiRequest;
  identityType: string;
  attribute: string;
  initialApplicationId?: string;
  initialAccountType?: string;
  initialPath?: string;
  definitions: { key: string; displayName: string }[];
  targets?: {
    applicationId: string;
    applicationName: string;
    accountType?: string;
    path: string;
    enabled?: boolean;
    applicationActive?: boolean;
  }[];
}>();
const emit = defineEmits<{ saved: [] }>();
const attributeName = computed(
  () =>
    props.definitions.find((field) => field.key === props.attribute)?.displayName ??
    props.attribute,
);
function targetKey(target: { applicationId: string; accountType?: string; path: string }) {
  return `${target.applicationId}:${target.accountType ?? 'user'}:${target.path}`;
}
const initialTarget = props.targets?.find(
  (target) =>
    target.applicationId === props.initialApplicationId &&
    (!props.initialAccountType || target.accountType === props.initialAccountType) &&
    (!props.initialPath || target.path === props.initialPath),
);
const expanded = ref(
  initialTarget ? targetKey(initialTarget) : props.initialApplicationId ? 'new' : '',
);
const editor = ref<InstanceType<typeof AttributeSyncTargetEditor>>();
const draftSummary = ref({ applicationName: 'Choose application', path: '', enabled: true });
type Target = NonNullable<typeof props.targets>[number];
const syncChanges = ref<Record<string, boolean>>({});
const saving = ref(false),
  error = ref('');
const dirty = computed(() => !!editor.value?.dirty || Object.keys(syncChanges.value).length > 0);
function syncEnabled(target: Target) {
  return syncChanges.value[targetKey(target)] ?? target.enabled === true;
}
function changeSync(target: Target, enabled: boolean) {
  if (saving.value) return;
  syncChanges.value[targetKey(target)] = enabled;
}
function editorSaved() {
  if (!saving.value) {
    delete syncChanges.value[expanded.value];
    expanded.value = '';
    emit('saved');
  }
}
async function saveTargets() {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  let changed = false;
  try {
    if (editor.value && (editor.value.dirty || expanded.value === 'new')) {
      if (!(await editor.value.save())) return;
      delete syncChanges.value[expanded.value];
      changed = true;
      expanded.value = '';
    }
    const pending = (props.targets ?? []).filter((target) =>
      Object.hasOwn(syncChanges.value, targetKey(target)),
    );
    const scopes = new Map<string, Target[]>();
    for (const target of pending) {
      const scope = `${target.applicationId}:${target.accountType ?? 'user'}`;
      scopes.set(scope, [...(scopes.get(scope) ?? []), target]);
    }
    for (const targets of scopes.values()) {
      const target = targets[0];
      const endpoint = `identity-configuration/types/${encodeURIComponent(props.identityType)}/applications/${target.applicationId}/attribute-sync`;
      const configuration = await props.request<{
        version: number;
        policies: AttributeSyncPolicy[];
      }>(endpoint);
      const policy = configuration.policies.find(
        (policy) => (policy.accountType ?? 'user') === (target.accountType ?? 'user'),
      );
      const rules = policy?.mappings ?? [];
      if (targets.some((target) => !rules.some((rule) => rule.target === target.path)))
        throw new Error('A target has changed. Reload the configuration before saving.');
      await props.request(
        endpoint,
        {
          version: configuration.version,
          accountType: target.accountType ?? 'user',
          rules: rules.map((rule) => {
            const target = targets.find((target) => target.path === rule.target);
            return target ? { ...rule, enabled: syncChanges.value[targetKey(target)] } : rule;
          }),
          requiredAttributes: policy?.requiredAttributes ?? [],
        },
        'PUT',
      );
      for (const target of targets) delete syncChanges.value[targetKey(target)];
      changed = true;
    }
    expanded.value = '';
  } catch (failure) {
    error.value =
      failure instanceof Error ? failure.message : 'Could not save target sync settings';
  } finally {
    saving.value = false;
    if (changed) emit('saved');
  }
}
function canLeave() {
  if (saving.value || editor.value?.busy) return false;
  return !dirty.value || window.confirm('Discard unsaved target changes?');
}
function toggle(key: string) {
  if (!saving.value && (editor.value?.canLeave() ?? true)) {
    if (expanded.value === 'new') delete syncChanges.value.new;
    expanded.value = expanded.value === key ? '' : key;
  }
}
function addTarget() {
  if (expanded.value === 'new') return;
  if (!saving.value && (editor.value?.canLeave() ?? true)) {
    expanded.value = 'new';
    delete syncChanges.value.new;
    draftSummary.value = { applicationName: 'Choose application', path: '', enabled: true };
  }
}
function editTarget(target: { applicationId: string; accountType?: string; path?: string }) {
  const found = props.targets?.find(
    (item) =>
      item.applicationId === target.applicationId &&
      (item.accountType ?? 'user') === (target.accountType ?? 'user') &&
      (!target.path || item.path === target.path),
  );
  if (found && !saving.value && (editor.value?.canLeave() ?? true)) {
    if (expanded.value === 'new') delete syncChanges.value.new;
    expanded.value = targetKey(found);
  }
}
defineExpose({ canLeave, editTarget });
</script>
<template>
  <section aria-label="Attribute synchronization targets">
    <p>
      Choose the application fields that receive <strong>{{ attributeName }}</strong
      >.
    </p>
    <p class="form-text">
      Each target has its own sync setting. Preview a target with an identity even when sync is off.
    </p>
    <AttributeMappingCard
      v-for="(target, index) in targets"
      :key="targetKey(target)"
      :expanded="expanded === targetKey(target)"
      @toggle="toggle(targetKey(target))"
    >
      <template #summary>
        <strong>{{ index + 1 }} · {{ target.applicationName }}</strong>
        <small class="d-block text-body-secondary mt-1"
          >{{ attributeName }} → {{ target.path
          }}<span v-if="target.applicationActive === false"> · Application inactive</span></small
        >
      </template>
      <template #actions>
        <label class="form-check form-switch mb-0">
          <input
            type="checkbox"
            role="switch"
            class="form-check-input"
            :checked="syncEnabled(target)"
            :disabled="saving || editor?.busy"
            :aria-label="`Sync ${attributeName} to ${target.applicationName} ${target.path}`"
            @change="changeSync(target, ($event.target as HTMLInputElement).checked)"
          />
          <span class="form-check-label">Sync</span>
        </label>
      </template>
      <AttributeSyncTargetEditor
        :ref="
          (instance) => {
            editor = instance as InstanceType<typeof AttributeSyncTargetEditor> | undefined;
          }
        "
        :request="request"
        :identity-type="identityType"
        :attribute="attribute"
        :definitions="definitions"
        :initial-application-id="target.applicationId"
        :initial-account-type="target.accountType"
        :initial-path="target.path"
        :enabled-override="syncChanges[targetKey(target)]"
        @saved="editorSaved"
      />
    </AttributeMappingCard>
    <AttributeMappingCard v-if="expanded === 'new'" expanded @toggle="toggle('new')">
      <template #summary>
        <strong>{{ (targets?.length ?? 0) + 1 }} · {{ draftSummary.applicationName }}</strong>
        <small class="d-block text-body-secondary mt-1"
          >{{ attributeName }} → {{ draftSummary.path || 'Target account field' }}</small
        >
      </template>
      <template #actions>
        <label class="form-check form-switch mb-0">
          <input
            type="checkbox"
            role="switch"
            class="form-check-input"
            :checked="draftSummary.enabled"
            :disabled="saving || editor?.busy"
            aria-label="Sync new target"
            @change="
              syncChanges.new = ($event.target as HTMLInputElement).checked;
              draftSummary.enabled = syncChanges.new;
            "
          />
          <span class="form-check-label">Sync</span>
        </label>
      </template>
      <AttributeSyncTargetEditor
        :ref="
          (instance) => {
            editor = instance as InstanceType<typeof AttributeSyncTargetEditor> | undefined;
          }
        "
        :request="request"
        :identity-type="identityType"
        :attribute="attribute"
        :definitions="definitions"
        :initial-application-id="initialTarget ? undefined : initialApplicationId"
        :initial-account-type="initialAccountType"
        :enabled-override="syncChanges.new"
        @summary="draftSummary = $event"
        @saved="editorSaved"
      />
    </AttributeMappingCard>
    <AppButton
      :disabled="expanded === 'new' || saving || editor?.busy"
      @click="addTarget"
      class="mt-3"
      label="＋ Add application target"
    />
    <p v-if="error" class="alert alert-danger mt-3" role="alert">{{ error }}</p>
    <div class="d-flex flex-wrap align-items-center justify-content-end gap-3 border-top pt-3 mt-3">
      <span class="form-text">{{
        dirty ? 'Unsaved target changes' : 'All target changes saved'
      }}</span>
      <AppButton
        :disabled="!dirty || saving || editor?.busy"
        @click="saveTargets"
        variant="primary"
        label="Save targets"
      />
    </div>
  </section>
</template>
