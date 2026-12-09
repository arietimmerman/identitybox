<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { computed, onMounted, ref, useId } from 'vue';
import IdentityFilterEditor from '../../../shared/components/IdentityFilterEditor.vue';
import { empty, type Catalog, type Filter } from '../../../shared/query-model';
import { scopeSummary, unrestricted, type RecipientRule } from '../recipient-rule';
const props = defineProps<{
  rule: RecipientRule;
  catalog: Catalog;
  request: ApiRequest;
  isNew: boolean;
}>();
const emit = defineEmits<{ apply: [rule: RecipientRule]; cancel: [] }>();
const id = useId();
const title = ref<HTMLHeadingElement>();
onMounted(() => title.value?.focus());
const scopes = ref([
  {
    key: 'requester',
    title: 'Who may request?',
    description: 'The people allowed to use this rule.',
    matching: !unrestricted(props.rule.requesterFilter),
    filter: JSON.parse(JSON.stringify(props.rule.requesterFilter)) as Filter,
  },
  {
    key: 'recipient',
    title: 'Who may they request for?',
    description: 'The people they may select as recipients.',
    matching: props.isNew || !unrestricted(props.rule.recipientFilter),
    filter: JSON.parse(JSON.stringify(props.rule.recipientFilter)) as Filter,
  },
]);
const result = computed<RecipientRule>(() => ({
  type: 'filter',
  requesterFilter: scopes.value[0].matching ? scopes.value[0].filter : empty(),
  recipientFilter: scopes.value[1].matching ? scopes.value[1].filter : empty(),
}));
const missingConditions = computed(() =>
  scopes.value.some((scope) => scope.matching && unrestricted(scope.filter)),
);
function apply() {
  if (!missingConditions.value) emit('apply', result.value);
}
</script>
<template>
  <section class="p-3 p-md-4" aria-label="Identity rule editor">
    <div class="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
      <div>
        <h3 ref="title" tabindex="-1" class="fs-5 mb-2">
          {{ isNew ? 'New identity rule' : 'Edit identity rule' }}
        </h3>
        <p class="mb-0 text-body-secondary">
          Choose who can make requests and who those requests can be for.
        </p>
      </div>
    </div>
    <div class="row g-4">
      <div v-for="(scope, index) in scopes" :key="scope.key" class="col-12 col-xl-6">
        <section class="border rounded p-3 h-100" :aria-labelledby="`${id}-${scope.key}-title`">
          <h4 :id="`${id}-${scope.key}-title`" class="fs-6 mb-2">
            <span class="text-body-secondary me-2">{{ index + 1 }}</span
            >{{ scope.title }}
          </h4>
          <p class="small text-body-secondary">{{ scope.description }}</p>
          <div
            class="d-flex flex-wrap gap-3 mb-3"
            role="radiogroup"
            :aria-labelledby="`${id}-${scope.key}-title`"
          >
            <label class="d-flex gap-2 align-items-center"
              ><input
                type="radio"
                class="form-check-input mt-0"
                :name="`${id}-${scope.key}`"
                :checked="!scope.matching"
                @change="scope.matching = false"
              />All active people</label
            >
            <label class="d-flex gap-2 align-items-center"
              ><input
                type="radio"
                class="form-check-input mt-0"
                :name="`${id}-${scope.key}`"
                :checked="scope.matching"
                @change="scope.matching = true"
              />People matching conditions</label
            >
          </div>
          <IdentityFilterEditor
            v-if="scope.matching"
            v-model="scope.filter"
            :request="request"
            :catalog="catalog"
          />
          <p v-else class="small text-body-secondary mb-0">
            {{
              index === 0
                ? 'Any active person may use this rule.'
                : 'They may request for any other active person.'
            }}
          </p>
          <p
            v-if="scope.matching && unrestricted(scope.filter)"
            class="small text-body-secondary mt-2 mb-0"
          >
            Add a condition, or choose All active people.
          </p>
        </section>
      </div>
    </div>
    <div class="bg-body-tertiary rounded p-3 my-4" aria-label="Rule summary">
      <div class="small text-body-secondary mb-2">Rule preview</div>
      <div class="row align-items-center g-3">
        <div class="col-12 col-md">
          <strong>{{
            scopes[0].matching && unrestricted(scopes[0].filter)
              ? 'Choose requester conditions'
              : scopeSummary(result.requesterFilter, catalog)
          }}</strong>
        </div>
        <div class="col-auto small text-body-secondary">to request access for →</div>
        <div class="col-12 col-md">
          <strong>{{
            scopes[1].matching && unrestricted(scopes[1].filter)
              ? 'Choose recipient conditions'
              : scopeSummary(result.recipientFilter, catalog)
          }}</strong>
        </div>
      </div>
      <p class="small text-body-secondary mt-3 mb-0">
        Other permission rules still apply. Requests for yourself follow the self-service setting.
      </p>
    </div>
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-3 border-top pt-3">
      <small class="text-body-secondary"
        >Review the rule here, then save request permissions on the overview.</small
      >
      <div class="d-flex gap-2">
        <AppButton @click="emit('cancel')" label="Cancel" />
        <AppButton
          :disabled="missingConditions"
          @click="apply"
          variant="primary"
          :label="isNew ? 'Add rule' : 'Done'"
        />
      </div>
    </div>
  </section>
</template>
