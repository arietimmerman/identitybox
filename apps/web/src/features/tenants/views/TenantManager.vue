<script setup lang="ts">
import AppButton from '../../../shared/components/AppButton.vue';
import IdentityBoxBrand from '../../../shared/components/IdentityBoxBrand.vue';
import { readDemoIntent, clearDemoIntent } from '../demo-intent';
import { ref, onUnmounted } from 'vue';
const email = ref(''),
  name = ref(''),
  demo = ref(false),
  account = ref(''),
  error = ref(''),
  notice = ref(''),
  busy = ref(false),
  checking = ref(true),
  developmentLogin = ref(false),
  offset = ref(0);
const tenants = ref<{ id: string; name: string }[]>([]),
  providers = ref<string[]>([]);
const key = 'identitybox.manager-token';
const mcpKey = 'identitybox.manager-mcp';
const mcpRequest = ref<Record<string, string> | null>(null);
const mcpClient = ref<{ name: string; redirectUri: string } | null>(null);
try {
  const incoming = new URLSearchParams(location.search).get('mcp');
  if (incoming && incoming.length < 12000) sessionStorage.setItem(mcpKey, incoming);
  const stored = JSON.parse(sessionStorage.getItem(mcpKey) ?? 'null');
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) mcpRequest.value = stored;
} catch {
  sessionStorage.removeItem(mcpKey);
}
const intent = mcpRequest.value ? null : readDemoIntent();
async function describeMcp() {
  if (!mcpRequest.value) return;
  const response = await fetch('/auth/mcp/describe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mcpRequest.value),
  });
  if (!response.ok)
    throw new Error(
      'This AI connection request is invalid or expired. Start again from your assistant.',
    );
  mcpClient.value = await response.json();
}
function discardMcp() {
  sessionStorage.removeItem(mcpKey);
  location.assign('/');
}
function cancelMcp() {
  if (!mcpClient.value || !mcpRequest.value) return;
  const url = new URL(mcpClient.value.redirectUri);
  url.searchParams.set('error', 'access_denied');
  if (mcpRequest.value.state) url.searchParams.set('state', mcpRequest.value.state);
  sessionStorage.removeItem(mcpKey);
  location.assign(url.href);
}
async function connectMcp(tenantId: string) {
  await perform(async () => {
    const result = await api('mcp/authorize', { ...mcpRequest.value, tenantId, consent: true });
    sessionStorage.removeItem(mcpKey);
    clearDemoIntent();
    location.assign(result.redirectUri);
  });
}
const choice = ref<'fresh' | 'fork'>('fork');
const forkJobs = ref<
  { id: string; name: string; status: string; error?: string; tenant_id: string }[]
>([]);
let forkTimer: ReturnType<typeof setTimeout> | undefined;
let forkKey = crypto.randomUUID();
onUnmounted(() => clearTimeout(forkTimer));
async function loadForks() {
  forkJobs.value = await api('forks');
  clearTimeout(forkTimer);
  if (forkJobs.value.some((j) => ['queued', 'running'].includes(j.status)))
    forkTimer = setTimeout(() => void perform(loadForks), 3000);
}

async function api(path: string, body?: unknown) {
  const response = await fetch(`/auth/manager/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionStorage.getItem(key) ?? ''}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      Array.isArray(data.message) ? data.message.join('. ') : (data.message ?? 'Request failed'),
    );
  return data;
}
async function perform(work: () => Promise<void>) {
  busy.value = true;
  error.value = '';
  try {
    await work();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function load() {
  tenants.value = await api(`tenants?offset=${offset.value}`);
  await loadForks();
}
async function page(delta: number) {
  await perform(async () => {
    offset.value += delta;
    await load();
  });
}
async function magic() {
  await perform(async () => {
    notice.value = (
      await api('magic-link', {
        email: email.value,
        ...(mcpRequest.value ? { mcp: mcpRequest.value } : {}),
      })
    ).message;
  });
}
async function loginForDevelopment() {
  if (busy.value) return;
  await perform(async () => {
    const result = await api('development-login', { email: email.value });
    sessionStorage.setItem(key, result.token);
    account.value = (await api('session')).email;
    offset.value = 0;
    await load();
    notice.value = '';
  });
}
async function oauth(provider: string) {
  await perform(async () => {
    const flow = await api(`${provider}/start`, {});
    sessionStorage.setItem('identitybox.manager-oauth', JSON.stringify({ provider, ...flow }));
    location.assign(flow.authorizationUrl);
  });
}
async function open(id: string) {
  await perform(async () => {
    const { token, navigation } = await api(
      `tenants/${id}/open`,
      intent ? { sourceTenantId: intent.tenantId, returnHash: intent.hash } : {},
    );
    sessionStorage.setItem(`identitybox.token.${id}`, token);
    clearDemoIntent();
    location.assign(
      `/${id}/${typeof navigation === 'string' && /^#[a-z][a-z0-9-]*(?:\?[^#]*)?$/.test(navigation) ? navigation : ''}`,
    );
  });
}
async function create() {
  if (busy.value) return;
  await perform(async () => {
    if (intent && choice.value === 'fork') {
      await api(`demos/${intent.tenantId}/fork`, { name: name.value, idempotencyKey: forkKey });
      forkKey = crypto.randomUUID();
      notice.value = 'Your private sandbox is being created.';
      await load();
      return;
    }
    const tenant = await api('tenants', { name: name.value, demo: intent ? false : demo.value });
    name.value = '';
    demo.value = false;
    offset.value = 0;
    await load();
    notice.value = `${tenant.name} is ready to open.`;
  });
}
async function logout() {
  await perform(async () => {
    await api('logout', {});
    sessionStorage.removeItem(key);
    account.value = '';
    tenants.value = [];
  });
}
async function initialize() {
  await perform(async () => {
    await describeMcp();
    if (intent) name.value = `${intent.name} — my workspace`.slice(0, 120);
    providers.value = await api('providers');
    developmentLogin.value = (await api('options')).developmentLogin === true;
    const token = new URLSearchParams(location.hash.slice(1)).get('manager-token');
    if (token) {
      history.replaceState(null, '', '/');
      sessionStorage.setItem(key, (await api('consume', { token })).token);
    }
    if (/^\/manager\/(google|github)\/callback$/.test(location.pathname)) {
      const provider = location.pathname.split('/')[2];
      const query = new URLSearchParams(location.search);
      const stored = sessionStorage.getItem('identitybox.manager-oauth');
      sessionStorage.removeItem('identitybox.manager-oauth');
      history.replaceState(null, '', '/');
      const flow = stored ? JSON.parse(stored) : null;
      if (!flow || flow.provider !== provider || flow.state !== query.get('state'))
        throw new Error('Login was started in another browser. Start again.');
      const result = await api(`${provider}/complete`, {
        state: flow.state,
        browserSecret: flow.browserSecret,
        code: query.get('code') ?? undefined,
        error: query.get('error') ?? undefined,
      });
      sessionStorage.setItem(key, result.token);
    }
    if (sessionStorage.getItem(key)) {
      try {
        account.value = (await api('session')).email;
        await load();
      } catch (e) {
        sessionStorage.removeItem(key);
        throw e;
      }
    }
  });
  checking.value = false;
}
void initialize();
</script>
<template>
  <div class="min-vh-100 entry-page">
    <nav class="navbar bg-body border-bottom px-3 px-sm-4 py-3">
      <a class="navbar-brand fw-semibold" href="/"><IdentityBoxBrand /></a
      ><AppButton v-if="account" :disabled="busy" @click="logout" type="submit" label="Log out" />
    </nav>
    <main class="container py-5" style="max-width: 880px">
      <header :class="account ? 'mb-4' : 'text-center mb-4'">
        <p class="entry-eyebrow">Limosa Identitybox · Tenant manager</p>
        <h1 class="fs-2 fw-semibold mb-2">
          {{
            mcpRequest
              ? 'Connect your AI assistant'
              : account
                ? 'Your workspaces'
                : 'Welcome to Limosa Identitybox'
          }}
        </h1>
        <p class="text-body-secondary mb-0">
          {{
            mcpRequest
              ? 'No existing account needed. Sign in, choose or create your workspace, then approve the connection.'
              : account
                ? 'Create and manage your organization’s tenants.'
                : 'Sign in to manage your tenants and get started.'
          }}
        </p>
      </header>
      <section
        v-if="mcpClient"
        class="card entry-panel p-4 mb-4"
        aria-labelledby="mcp-consent-title"
      >
        <h2 id="mcp-consent-title" class="fs-5">{{ mcpClient.name }} wants to connect</h2>
        <p>
          This assistant will be able to read and change data in the workspace you select, using
          your current permissions. Configured approval rules still apply. Only connect an assistant
          you trust.
        </p>
        <p class="small text-body-secondary text-break">
          Return address: {{ mcpClient.redirectUri }}
        </p>
        <p v-if="account">
          Select <strong>Approve &amp; connect</strong> beside a workspace to grant access. Creating
          a workspace does not grant access by itself. You can disconnect the assistant later from
          API &amp; AI connections in that workspace.
        </p>
        <AppButton :disabled="busy" @click="cancelMcp" label="Cancel connection" />
      </section>
      <p v-if="checking">Checking your session…</p>
      <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
      <AppButton
        v-if="mcpRequest && !mcpClient && !checking"
        @click="discardMcp"
        label="Discard expired connection request"
      />
      <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
      <template v-if="!checking">
        <div v-if="!account" class="card entry-panel p-4 p-sm-5 mx-auto" style="max-width: 460px">
          <h2 class="fs-5 fw-semibold mb-4">
            {{ mcpRequest ? 'Sign in or get started' : 'Sign in to the tenant manager' }}
          </h2>
          <button
            v-for="provider in providers"
            :key="provider"
            class="btn btn-outline-secondary mb-2 py-2"
            :disabled="busy"
            @click="oauth(provider)"
          >
            Continue with {{ provider === 'github' ? 'GitHub' : 'Google' }}
          </button>
          <div v-if="providers.length" class="entry-divider my-3"><span>or use email</span></div>
          <form
            class="d-grid gap-3 mt-3"
            @submit.prevent="developmentLogin ? loginForDevelopment() : magic()"
          >
            <label class="form-label fw-medium mb-0" for="manager-email">Email address</label
            ><input
              id="manager-email"
              v-model="email"
              class="form-control"
              type="email"
              autocomplete="email"
              maxlength="254"
              required
            />
            <AppButton
              :disabled="busy"
              type="submit"
              variant="primary"
              :label="developmentLogin ? 'Log in for development' : 'Send magic link'"
            />
            <p v-if="developmentLogin" class="form-text mb-0">
              Development access: sign in with this email without opening a login link.
            </p>
            <AppButton
              v-if="developmentLogin"
              :disabled="busy || !email.trim()"
              @click="magic"
              label="Send magic link instead"
            />
          </form>
        </div>
        <template v-else>
          <p class="text-body-secondary">Signed in as {{ account }}</p>
          <form class="card entry-panel p-4 my-4" @submit.prevent="create">
            <h2 class="fs-5">{{ intent ? 'Create your workspace' : 'Create a tenant' }}</h2>
            <fieldset v-if="intent" class="mb-3">
              <legend class="fs-6">How would you like to start?</legend>
              <label class="form-check"
                ><input v-model="choice" type="radio" class="form-check-input" value="fork" /><span
                  class="form-check-label"
                  >Fork the demo into a private sandbox</span
                ></label
              >
              <label class="form-check"
                ><input v-model="choice" type="radio" class="form-check-input" value="fresh" /><span
                  class="form-check-label"
                  >Create a fresh tenant</span
                ></label
              >
            </fieldset>
            <label class="form-label" for="tenant-name">Tenant name</label>
            <div class="d-flex flex-column flex-sm-row gap-2">
              <input
                id="tenant-name"
                v-model="name"
                class="form-control"
                maxlength="120"
                required
              /><AppButton
                :disabled="busy || !name.trim()"
                class="text-nowrap"
                type="submit"
                variant="primary"
                :label="busy ? 'Creating tenant…' : 'Create tenant'"
              />
            </div>
            <div v-if="!intent" class="form-check mt-3">
              <input
                id="tenant-demo"
                v-model="demo"
                class="form-check-input"
                type="checkbox"
                :disabled="busy"
                aria-describedby="tenant-demo-description"
              />
              <label class="form-check-label" for="tenant-demo">Include demo data</label>
              <p id="tenant-demo-description" class="form-text mb-0">
                Explore 200 fictional employees, HR and target applications with attribute mappings,
                reporting lines, roles, and access requests ready for approval.
              </p>
            </div>
          </form>
          <ul v-if="forkJobs.length" class="list-group mb-4">
            <li
              v-for="job in forkJobs"
              :key="job.id"
              class="list-group-item d-flex align-items-center gap-2"
            >
              <span class="me-auto"
                >{{ job.name }} · {{ job.status }}
                <span v-if="job.error" class="text-danger">{{ job.error }}</span></span
              >
              <AppButton
                v-if="job.status === 'ready'"
                :disabled="busy"
                @click="open(job.tenant_id)"
                type="submit"
                variant="outline-primary"
                label="Open"
              />
            </li>
          </ul>
          <h2 class="fs-5">Your tenants</h2>
          <p v-if="!tenants.length" class="card entry-panel p-4 text-body-secondary">
            No tenants on this page. Create a tenant above to get started.
          </p>
          <ul class="list-group">
            <li
              v-for="tenant in tenants"
              :key="tenant.id"
              class="list-group-item d-flex justify-content-between align-items-center gap-3 p-3"
            >
              <span class="fw-medium text-break">{{ tenant.name }}</span
              ><AppButton
                :disabled="busy || (!!mcpRequest && !mcpClient)"
                @click="mcpRequest ? connectMcp(tenant.id) : open(tenant.id)"
                class="flex-shrink-0"
                type="submit"
                variant="outline-primary"
                :label="mcpRequest ? 'Approve & connect' : 'Open'"
              />
            </li>
          </ul>
          <div class="d-flex gap-2 mt-3">
            <AppButton
              :disabled="busy || offset === 0"
              @click="page(-25)"
              type="submit"
              label="Previous"
            /><AppButton
              :disabled="busy || tenants.length < 25"
              @click="page(25)"
              type="submit"
              label="Next"
            />
          </div>
        </template>
      </template>
    </main>
  </div>
</template>
