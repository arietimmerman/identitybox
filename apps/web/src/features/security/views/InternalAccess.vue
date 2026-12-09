<script setup lang="ts">
import WorkspaceHeading from '../../../shared/components/WorkspaceHeading.vue';
import AppButton from '../../../shared/components/AppButton.vue';
import FormField from '../../../shared/components/FormField.vue';
import type { ApiRequest } from '../../../shared/api/api-client';

import { ref, watch, nextTick } from 'vue';
import TagSelector from '../../../shared/components/TagSelector.vue';
import PlatformObjectSelector from '../components/PlatformObjectSelector.vue';
import AppDialog from '../../../shared/components/AppDialog.vue';
const props = defineProps<{
  request: ApiRequest;
}>();
type Row = {
  permission_count?: number;
  object_count?: number;
  id: string;
  name?: string;
  resource?: string;
  object_id?: string;
  tag_id?: string;
};
type Config = {
  platformApplication?: { id: string; name: string };
  tags: Row[];
  assignments: Row[];
  objects: Row[];
  tagOffset: number;
  tagLimit: number;
  tagTotal: number;
  assignmentTotal: number;
  assignmentOffset: number;
};
const data = ref<Config>({
  tags: [],
  assignments: [],
  objects: [],
  tagOffset: 0,
  tagLimit: 50,
  tagTotal: 0,
  assignmentTotal: 0,
  assignmentOffset: 0,
});
const tab = ref<'overview' | 'permissions' | 'tags'>('overview');
const success = ref('');
const error = ref(''),
  busy = ref(false),
  name = ref(''),
  resource = ref('applications'),
  scope = ref('tenant'),
  objectId = ref(''),
  tagId = ref('');
const tagSearch = ref(''),
  tagOffset = ref(0);
const removing = ref<{ collection: string; row: Row }>();
const assignmentOffset = ref(0);
const selectedTag = ref<Row>();
async function permissionForTag(tag: Row) {
  tab.value = 'permissions';
  await nextTick();
  scope.value = 'tag';
  selectedTag.value = tag;
  tagId.value = tag.id;
  name.value = `Read ${resource.value} tagged ${tag.name}`.slice(0, 120);
}
const types = ['applications', 'identities', 'accounts', 'roles', 'workgroups'];
const label = (rows: Row[], id?: string) => rows.find((r) => r.id === id)?.name || id || '—';
async function load() {
  data.value = await props.request<Config>(
    `internal-access?search=${encodeURIComponent(tagSearch.value)}&offset=${tagOffset.value}&assignmentOffset=${assignmentOffset.value}`,
  );
}
async function tagsPage(offset = 0) {
  tagOffset.value = offset;
  assignmentOffset.value = 0;
  try {
    await load();
  } catch (e) {
    error.value = String(e);
  }
}
async function assignmentPage(offset: number) {
  assignmentOffset.value = offset;
  try {
    await load();
  } catch (e) {
    error.value = String(e);
  }
}
async function act(path: string, body?: unknown, method?: string) {
  busy.value = true;
  error.value = '';
  success.value = '';
  try {
    await props.request(`internal-access/${path}`, body, method);
    await load();
    name.value = '';
    success.value =
      path === 'permissions'
        ? 'Permission created. Assign the new entitlement to identities directly or through a role, then follow its provisioning status.'
        : 'Tags updated.';
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
async function remove() {
  if (!removing.value) return;
  await act(`${removing.value.collection}/${removing.value.row.id}`, undefined, 'DELETE');
  if (!error.value) removing.value = undefined;
}
watch(resource, () => {
  objectId.value = '';
});
watch(scope, () => {
  objectId.value = '';
});
watch(tab, () => {
  objectId.value = '';
  tagId.value = '';
  name.value = '';
  error.value = '';
});
load().catch((e) => (error.value = String(e)));
</script>
<template>
  <section class="container-fluid px-3 px-lg-4 py-4">
    <WorkspaceHeading>Platform permissions</WorkspaceHeading>
    <p>
      Limosa Identitybox is a built-in application. Govern its permissions using the entitlement
      catalog, regular roles, access requests and certifications.
    </p>
    <nav class="nav nav-tabs mb-4" aria-label="Platform access">
      <button
        v-for="item in ['overview', 'permissions', 'tags'] as const"
        :key="item"
        class="nav-link text-capitalize"
        :disabled="busy"
        :class="{ active: tab === item }"
        :aria-pressed="tab === item"
        @click="tab = item"
      >
        {{ item === 'permissions' ? 'Scoped permissions' : item }}
      </button>
    </nav>
    <p v-if="error" role="alert" class="alert alert-danger">{{ error }}</p>
    <p v-if="success" role="status" class="alert alert-success">
      {{ success }}
      <a
        v-if="data.platformApplication"
        :href="`#entitlements?applicationId=${data.platformApplication.id}`"
        >Open platform entitlements</a
      >
    </p>
    <form class="card p-3 my-3 gap-3" v-if="tab === 'tags'" @submit.prevent="tagsPage()">
      <FormField
        label="Find tags"
        label-class="form-label d-grid gap-1 mb-0"
        v-model="tagSearch"
        maxlength="200"
      />
      <AppButton type="submit" label="Search tags" />
      <div class="d-flex flex-wrap gap-2">
        <AppButton
          :disabled="tagOffset === 0"
          @click="tagsPage(Math.max(0, tagOffset - 50))"
          label="Previous tags"
        />
        <AppButton
          :disabled="tagOffset + 50 >= data.tagTotal"
          @click="tagsPage(tagOffset + 50)"
          label="Next tags"
        />
      </div>
      <small
        >{{ data.tagTotal }} tags · showing {{ tagOffset + (data.tags.length ? 1 : 0) }}–{{
          tagOffset + data.tags.length
        }}</small
      >
    </form>
    <section v-if="tab === 'overview'" class="card p-4">
      <h2 class="fs-5 mb-3">Govern platform access</h2>
      <p>
        Assign platform entitlements to identities directly or include them in regular roles. The
        platform connector provisions login accounts and permissions, and verifies changes through
        the normal fulfillment process.
      </p>
      <p v-if="data.platformApplication">
        <a :href="`#applications/${data.platformApplication.id}`"
          >Open Limosa Identitybox application</a
        >
        ·
        <a :href="`#entitlements?applicationId=${data.platformApplication.id}`"
          >Browse platform entitlements</a
        >
      </p>
      <p>
        <a href="#roles">Manage roles</a> · <a href="#identities">Manage identities</a> ·
        <a href="#certification-campaigns">Review access</a>
      </p>
      <p>
        Login accounts are explicitly linked to governed identities. Disabling an identity stops its
        login access immediately. At least one active platform administrator must remain.
      </p>
    </section>
    <section v-if="tab === 'permissions'" class="card p-4 gap-3">
      <h2 class="fs-5 mb-3">Create a scoped permission</h2>
      <p>
        The catalog includes platform administration and tenant-wide read permissions. Create a
        narrower read entitlement for a specific object or objects carrying a tag, then assign it
        through the catalog or a role.
      </p>
      <form
        class="d-grid gap-3"
        @submit.prevent="
          act('permissions', {
            name,
            resource,
            scope,
            ...(scope === 'object' ? { objectId } : {}),
            ...(scope === 'tag' ? { tagId } : {}),
          })
        "
      >
        <FormField
          label="Name"
          label-class="form-label d-grid gap-1 mb-0"
          required
          maxlength="120"
          v-model="name"
          :disabled="busy"
        />
        <FormField
          label="Read access to"
          label-class="form-label d-grid gap-1 mb-0"
          as="select"
          v-model="resource"
          :disabled="busy"
          ><option v-for="t in types" :key="t">{{ t }}</option></FormField
        >
        <FormField
          label="Scope"
          label-class="form-label d-grid gap-1 mb-0"
          as="select"
          v-model="scope"
          :disabled="busy"
          ><option value="tenant">All objects in this tenant</option>
          <option value="object">Specific object</option>
          <option value="tag">Objects with a tag</option></FormField
        >
        <PlatformObjectSelector
          v-if="scope === 'object'"
          v-model="objectId"
          :resource="resource"
          :request="request"
          :disabled="busy"
        />
        <TagSelector
          v-if="scope === 'tag'"
          v-model="tagId"
          :resource="resource"
          :request="request"
          :disabled="busy"
          @selected="selectedTag = $event"
        />
        <p v-if="scope === 'tag' && tagId && selectedTag" class="small">
          Selected tag: <strong>{{ selectedTag.name }}</strong>
        </p>
        <p v-if="scope === 'tag'" class="small text-body-secondary">
          This permission allows reading {{ resource }} carrying the selected tag. Future tag
          changes update its scope immediately. Tags on an application do not grant access to its
          accounts or linked identities.
        </p>
        <AppButton
          :disabled="busy || (scope === 'object' && !objectId) || (scope === 'tag' && !tagId)"
          type="submit"
          variant="primary"
          label="Create catalog entitlement"
        />
      </form>
    </section>
    <section class="card p-4 gap-3" v-if="tab === 'tags'">
      <h2 class="fs-5 mb-3">Object tags</h2>
      <p>
        Use a small, consistent vocabulary, such as <code>region:emea</code> or
        <code>team:finance</code>. Reuse existing tags and keep sensitive personal data out of tag
        names.
      </p>
      <p class="small text-body-secondary">
        Add or remove tags from identity, account and application directories or detail pages. Tags
        are independent on each object. Only administrators can change them.
      </p>
      <details class="border rounded p-3">
        <summary>Use tags for permissions</summary>
        <ol class="mt-3 mb-0">
          <li>Create a tag and apply it to the objects you want to share.</li>
          <li>Choose “Create permission” beside that tag and select the object type.</li>
          <li>
            Assign the resulting Limosa Identitybox entitlement directly to identities or include it in
            a role.
          </li>
          <li>Monitor provisioning in Tasks and review access regularly.</li>
        </ol>
        <p class="small mt-3 mb-0">
          A tag alone grants no access. Once used by a permission, adding or removing it immediately
          changes that permission’s scope. Other grants can still allow access.
        </p>
      </details>
      <form class="d-grid gap-3" @submit.prevent="act('tags', { name })">
        <FormField
          label="Name"
          label-class="form-label d-grid gap-1 mb-0"
          required
          maxlength="120"
          v-model="name"
          :disabled="busy"
        /><AppButton :disabled="busy" type="submit" variant="primary" label="Create tag" />
      </form>
      <ul class="list-group list-group-flush">
        <li
          v-for="t in data.tags"
          :key="t.id"
          class="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-2 px-0"
        >
          <span
            >{{ t.name
            }}<small class="d-block text-body-secondary"
              >{{ t.object_count }} objects · {{ t.permission_count }} permissions</small
            ></span
          >
          <AppButton
            :disabled="busy"
            @click="permissionForTag(t)"
            class="btn-sm"
            type="submit"
            variant="outline-primary"
            label="Create permission"
          />
          <AppButton
            :disabled="busy || !!t.permission_count"
            :title="
              t.permission_count
                ? 'This tag is used by scoped permissions and must be retained'
                : undefined
            "
            @click="removing = { collection: 'tags', row: t }"
            type="submit"
            variant="outline-danger"
            label="Delete tag"
          />
        </li>
      </ul>
      <details class="border rounded p-3">
        <summary>Tag an object</summary>
        <form
          class="d-grid gap-3"
          @submit.prevent="act('assignments', { resource, objectId, tagId })"
        >
          <FormField
            label="Object type"
            label-class="form-label d-grid gap-1 mb-0"
            as="select"
            v-model="resource"
            :disabled="busy"
            ><option v-for="t in types" :key="t">{{ t }}</option></FormField
          >
          <PlatformObjectSelector
            v-model="objectId"
            :resource="resource"
            :request="request"
            :disabled="busy"
          />
          <TagSelector v-model="tagId" :resource="resource" :request="request" :disabled="busy" />
          <AppButton
            :disabled="busy || !objectId || !tagId"
            type="submit"
            variant="primary"
            label="Assign tag"
          />
        </form>
      </details>
      <ul class="list-group list-group-flush">
        <li
          v-for="a in data.assignments"
          :key="a.id"
          class="list-group-item d-flex flex-wrap align-items-center justify-content-between gap-2 px-0"
        >
          {{ a.resource }} / {{ label(data.objects, a.object_id) }} →
          {{ label(data.tags, a.tag_id) }}
          <AppButton
            :disabled="busy"
            @click="removing = { collection: 'assignments', row: a }"
            type="submit"
            variant="outline-danger"
            label="Remove tag"
          />
        </li>
      </ul>
    </section>
    <div class="d-flex flex-wrap align-items-center gap-2 mt-3" v-if="tab === 'tags'">
      {{ data.assignmentTotal }} matching tag assignments
      <AppButton
        :disabled="assignmentOffset === 0"
        @click="assignmentPage(Math.max(0, assignmentOffset - 50))"
        type="submit"
        label="Previous assignments"
      />
      <AppButton
        :disabled="assignmentOffset + 50 >= data.assignmentTotal"
        @click="assignmentPage(assignmentOffset + 50)"
        type="submit"
        label="Next assignments"
      />
    </div>
    <AppDialog
      :open="!!removing"
      title="Remove tag or assignment?"
      :busy="busy"
      @close="removing = undefined"
    >
      <p>
        {{ removing?.row.name || 'This tag assignment' }} will be removed. Tags referenced by
        platform permissions must be retained.
      </p>
      <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
      <template #footer>
        <AppButton :disabled="busy" @click="removing = undefined" label="Cancel" />
        <AppButton :disabled="busy" @click="remove" variant="danger" label="Remove" />
      </template>
    </AppDialog>
  </section>
</template>
