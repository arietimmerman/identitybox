<script setup lang="ts">
import AppButton from '../shared/components/AppButton.vue';
import IdentityBoxBrand from '../shared/components/IdentityBoxBrand.vue';
import { saveDemoIntent } from '../features/tenants/demo-intent';
import AppDialog from '../shared/components/AppDialog.vue';
import TenantProduction from '../features/tenants/views/TenantProduction.vue';
import TenantAdministration from '../features/tenants/views/TenantAdministration.vue';
import McpConnection from '../features/security/views/McpConnection.vue';
import OAuthConsent from '../features/security/views/OAuthConsent.vue';
import TenantManager from '../features/tenants/views/TenantManager.vue';
import { provide, computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { createApiClient } from '../shared/api/api-client';
import WorkspaceNavigation from './WorkspaceNavigation.vue';
import { workspacePages } from './workspace-pages';
import { navigation, resolveSection, type Area, type Section } from './navigation';
import IdentitySelector from '../shared/components/IdentitySelector.vue';
import { completeOidc, startOidc, type LoginProvider } from '../features/security/oidc';
const section = ref<Section>(resolveSection(location.hash));
const mobileMenuOpen = ref(false);
const mcpConnectionOpen = ref(false);

const productionOpen = ref(false);
const tenantToolsBusy = ref(false);
const tenantToolsTab = ref<'copy' | 'version'>('version');
const anonymousDemo = ref(false),
  demoPrompt = ref(false),
  tenantMode = ref('production');
function makeWorkspace() {
  saveDemoIntent({ tenantId: tenantId.value, hash: location.hash, name: tenantName.value });
  location.assign('/');
}

function documentFocus() {
  document.getElementById('workspace-content')?.focus();
}
const currentPage = computed(() => navigation.find((item) => item.id === section.value)!);
provide(
  'workspaceNavigationGroup',
  computed(() => currentPage.value.group),
);
const workspaceProps = computed(() => {
  const page = workspacePages[section.value];
  const context = { isAdmin: isAdmin.value, tenant: tenantId.value, readOnly: anonymousDemo.value };
  return {
    ...Object.fromEntries((page.context ?? []).map((key) => [key, context[key]])),
    ...page.props,
  };
});
const areaTitle = computed(() =>
  currentPage.value.area === 'admin' ? 'Administration' : 'My work',
);
const lastSection = { work: 'access-requests', admin: 'dashboard' } as Record<Area, Section>;
function switchArea(area: Area) {
  location.hash = navigation.find((item) => item.id === lastSection[area])!.hash;
}
function route() {
  const destination = resolveSection(location.hash);
  const page = navigation.find((item) => item.id === destination)!;
  if (authenticated.value && !isAdmin.value && page.area === 'admin') {
    history.replaceState(null, '', `/${tenantId.value}/#access-requests`);
    section.value = 'access-requests';
  } else section.value = destination;
}
window.addEventListener('hashchange', route);
onUnmounted(() => window.removeEventListener('hashchange', route));
watch(section, async () => {
  mobileMenuOpen.value = false;
  lastSection[currentPage.value.area] = section.value;
  document.title = `${currentPage.value.label} · Limosa Identitybox`;
  await nextTick();
  document.getElementById('workspace-content')?.focus();
});
const development = import.meta.env.DEV;
const tenantId = ref(location.pathname.split('/')[1] ?? '');
const tenantInput = ref('');
const oauthKey = `identitybox.oauth.${tenantId.value}`;
const oauthInput = new URLSearchParams(location.search).get('oauth');
if (oauthInput && oauthInput.length < 12000) sessionStorage.setItem(oauthKey, oauthInput);
const oauthAuthorization = ref<Record<string, string> | null>(null);
try {
  oauthAuthorization.value = JSON.parse(sessionStorage.getItem(oauthKey) ?? 'null');
} catch {
  sessionStorage.removeItem(oauthKey);
}
function closeOAuth() {
  oauthAuthorization.value = null;
  sessionStorage.removeItem(oauthKey);
}

const tenants = ref<{ id: string; name: string }[]>([]);
const tenantName = ref('');
const authenticated = ref(false);
const isAdmin = ref(false);
const checking = ref(true);
const impersonation = ref<{ email: string; impersonatorEmail: string } | null>(null);
const impersonationBusy = ref(false);
const impersonationError = ref('');
const originalTokenKey = () => `identitybox.original-token.${tenantId.value}`;
async function impersonate(identity: { id: string } | null) {
  if (!identity || impersonationBusy.value) return;
  impersonationBusy.value = true;
  impersonationError.value = '';
  try {
    const original = sessionStorage.getItem(tokenKey())!;
    const result = await request<{ token: string }>('auth/impersonation', {
      identityId: identity.id,
    });
    sessionStorage.setItem(originalTokenKey(), original);
    sessionStorage.setItem(tokenKey(), result.token);
    location.assign(`/${tenantId.value}/#access-requests`);
    location.reload();
  } catch (e) {
    impersonationError.value = (e as Error).message;
    impersonationBusy.value = false;
  }
}
async function stopImpersonating() {
  impersonationBusy.value = true;
  impersonationError.value = '';
  try {
    const original = sessionStorage.getItem(originalTokenKey());
    await transport(
      '/auth/impersonation/stop',
      { token: sessionStorage.getItem(tokenKey()) },
      'POST',
      original ? { Authorization: `Bearer ${original}` } : undefined,
    );
    if (original) sessionStorage.setItem(tokenKey(), original);
    else sessionStorage.removeItem(tokenKey());
    sessionStorage.removeItem(originalTokenKey());
    location.assign(`/${tenantId.value}/#access-requests`);
    location.reload();
  } catch (e) {
    impersonationError.value = (e as Error).message;
    impersonationBusy.value = false;
  }
}
const email = ref('');
const error = ref('');
const notice = ref('');
const loading = ref(false);
const loginProviders = ref<LoginProvider[]>([]);
async function loadLoginProviders() {
  try {
    loginProviders.value = await request('auth/oidc/providers');
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function providerLogin(id: string) {
  loading.value = true;
  error.value = '';
  try {
    await startOidc(request, tenantId.value, id);
  } catch (e) {
    error.value = (e as Error).message;
    loading.value = false;
  }
}
const tokenKey = () => `identitybox.token.${tenantId.value}`;
function loginPage() {
  const original = sessionStorage.getItem(originalTokenKey());
  if (original) {
    sessionStorage.setItem(tokenKey(), original);
    sessionStorage.removeItem(originalTokenKey());
    location.replace(`/${tenantId.value}/#access-requests`);
    location.reload();
    return;
  }
  authenticated.value = false;
  isAdmin.value = false;
  mobileMenuOpen.value = false;
  document.title = 'Log in · Limosa Identitybox';
  sessionStorage.removeItem(tokenKey());
  history.replaceState(null, '', `/${tenantId.value}/login`);
  if (tenantId.value) void loadLoginProviders();
}
const transport = async <T,>(
  url: string,
  body?: unknown,
  method?: string,
  extraHeaders?: Record<string, string>,
): Promise<T> => {
  const verb = method ?? (body === undefined ? 'GET' : 'POST');
  if (
    anonymousDemo.value &&
    verb !== 'GET' &&
    !['/api/v1/reporting/query', '/api/v1/reporting/validate'].includes(url)
  ) {
    demoPrompt.value = true;
    throw new Error('Create your own workspace to make changes.');
  }
  const token = sessionStorage.getItem(tokenKey());
  const response = await fetch(url, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      'X-Tenant-Id': tenantId.value,
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined
        ? {}
        : {
            'Content-Type': 'application/json',
          }),
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const loadedRelease = document.querySelector<HTMLMetaElement>(
    'meta[name="identitybox-release"]',
  )?.content;
  const responseRelease = response.headers.get('X-IdentityBox-Release');
  if (loadedRelease && responseRelease && loadedRelease !== responseRelease) {
    location.reload();
    throw new Error('The product release changed. Reloading the workspace.');
  }
  if (response.status === 401) loginPage();
  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      data.detail ??
        (Array.isArray(data.message) ? data.message.join('. ') : data.message) ??
        'Request failed',
    );
  return data as T;
};
const request = createApiClient(transport);
const upgradeAvailable = ref(false);
let versionTimer: ReturnType<typeof setTimeout> | undefined;
let versionGeneration = 0;
watch(
  [authenticated, isAdmin, anonymousDemo, impersonation, tenantId, productionOpen],
  async () => {
    const generation = ++versionGeneration;
    clearTimeout(versionTimer);
    upgradeAvailable.value = false;
    if (!authenticated.value || !isAdmin.value || anonymousDemo.value || impersonation.value)
      return;
    const refresh = async () => {
      try {
        const status = await request<{
          pinned: boolean;
          line: string | null;
          lines: { id: string; ordinal: number }[];
          deployment: { state: string; lineOrdinal?: number } | null;
        }>('tenant/hosting');
        if (generation !== versionGeneration) return;
        const ordinal =
          status.deployment?.lineOrdinal ??
          status.lines.find((line) => line.id === status.line)?.ordinal;
        upgradeAvailable.value =
          status.pinned &&
          status.deployment?.state === 'local' &&
          ordinal !== undefined &&
          status.lines.some((line) => line.ordinal > ordinal);
      } catch {
        /* Optional update discovery must not interrupt tenant navigation. */
      }
      if (generation === versionGeneration) versionTimer = setTimeout(() => void refresh(), 60000);
    };
    await refresh();
  },
);
onUnmounted(() => {
  versionGeneration++;
  clearTimeout(versionTimer);
});

provide('credentialProviderRequest', request);
function selectTenant() {
  location.assign(`/${encodeURIComponent(tenantInput.value)}/`);
}
async function connect() {
  const session = await request<{
    isAdmin: boolean;
    anonymousDemo?: boolean;
    impersonation: { email: string; impersonatorEmail: string } | null;
  }>('auth/session');
  anonymousDemo.value = session.anonymousDemo === true;
  impersonation.value = session.impersonation;
  isAdmin.value = session.isAdmin;
  const tenant = await request<{ name: string; mode: string }>('tenant');
  tenantName.value = tenant.name;
  tenantMode.value = tenant.mode;
  authenticated.value = true;
  if (!location.hash || location.hash === '#') {
    const landingPage = isAdmin.value ? 'dashboard' : 'access-requests';
    history.replaceState(null, '', `/${tenantId.value}/#${landingPage}`);
  }
  route();
  lastSection[currentPage.value.area] = section.value;
  document.title = `${currentPage.value.label} · Limosa Identitybox`;
  history.replaceState(null, '', `/${tenantId.value}/${location.hash}`);
}
async function login(direct: boolean) {
  loading.value = true;
  error.value = '';
  notice.value = '';
  try {
    if (direct) {
      const result = await request<{ token: string }>('auth/development-login', {
        email: email.value,
      });
      sessionStorage.setItem(tokenKey(), result.token);
      await connect();
    } else {
      const result = await request<{ message: string }>('auth/magic-link', {
        email: email.value,
        ...(oauthAuthorization.value ? { oauth: JSON.stringify(oauthAuthorization.value) } : {}),
      });
      notice.value = result.message;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to log in';
  } finally {
    loading.value = false;
  }
}
async function logout() {
  try {
    if (impersonation.value) {
      const original = sessionStorage.getItem(originalTokenKey());
      if (original)
        await transport('/auth/logout', {}, 'POST', { Authorization: `Bearer ${original}` });
      sessionStorage.removeItem(originalTokenKey());
    }
    await request('auth/logout', {});
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to log out';
  } finally {
    loginPage();
  }
}
async function initialize() {
  try {
    if (!tenantId.value) {
      if (development) tenants.value = await request('auth/tenants');
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId.value)) {
      error.value = 'The URL must start with a valid tenant ID.';
      tenantId.value = '';
      if (development) tenants.value = await request('auth/tenants');
      return;
    }
    if (location.pathname === `/${tenantId.value}/login/oidc/callback`) {
      const result = await completeOidc(request, tenantId.value);
      if (result.token) sessionStorage.setItem(tokenKey(), result.token);
      if (result.linked) location.hash = 'login-security';
    }
    const magicToken = new URLSearchParams(location.hash.slice(1)).get('token');
    if (magicToken) {
      history.replaceState(null, '', `/${tenantId.value}/login`);
      const result = await request<{ token: string }>('auth/consume', { token: magicToken });
      sessionStorage.setItem(tokenKey(), result.token);
    }
    await connect();
  } catch (e) {
    loginPage();
    error.value = e instanceof Error ? e.message : 'Unable to load workspace';
  } finally {
    checking.value = false;
  }
}
const hostedDemo = location.origin === 'https://identity.limosa.io';
const managerPage = !location.pathname.split('/')[1] || location.pathname.startsWith('/manager/');
if (managerPage) checking.value = false;
else void initialize();
</script>

<template>
  <aside v-if="hostedDemo" aria-label="Hosted demo terms" class="text-center small bg-light border-bottom px-3 py-2">
    Demo and testing only. Use synthetic data and isolated test systems.
    <a href="https://limosa.io/terms" target="_blank" rel="noopener">Demo terms and conditions</a> ·
    <a href="https://limosa.io/privacy" target="_blank" rel="noopener">Privacy notice</a>
  </aside>
  <TenantManager v-if="managerPage" />
  <main
    v-else-if="authenticated && oauthAuthorization"
    class="min-vh-100 bg-body-tertiary d-flex flex-column align-items-center justify-content-center p-3 py-5"
    aria-labelledby="oauth-consent-title"
  >
    <IdentityBoxBrand class="fs-4 fw-semibold mb-3" />
    <p class="text-body-secondary mb-4">{{ tenantName }}</p>
    <OAuthConsent
      :request="request"
      :authorization="oauthAuthorization"
      :impersonation="impersonation"
      @close="closeOAuth"
    />
  </main>
  <template v-else>
    <AppDialog :open="demoPrompt" title="Make this your workspace" @close="demoPrompt = false">
      <p>
        This is a shared, read-only demo. Sign in to create a fresh tenant or a private copy of this
        demo, then make your changes there.
      </p>
      <template #footer
        ><AppButton @click="demoPrompt = false" type="submit" label="Keep exploring" /><AppButton
          @click="makeWorkspace"
          type="submit"
          variant="primary"
          label="Sign in and create a tenant"
      /></template>
    </AppDialog>
    <AppDialog
      :open="productionOpen"
      title="Tenant copies and versions"
      :busy="tenantToolsBusy"
      @close="productionOpen = false"
    >
      <div class="d-flex gap-2 mb-3" role="group" aria-label="Tenant management">
        <button
          class="btn"
          :disabled="tenantToolsBusy"
          :class="tenantToolsTab === 'version' ? 'btn-primary' : 'btn-outline-secondary'"
          :aria-pressed="tenantToolsTab === 'version'"
          @click="tenantToolsTab = 'version'"
        >
          Version and updates
        </button>
        <button
          class="btn"
          :disabled="tenantToolsBusy"
          :class="tenantToolsTab === 'copy' ? 'btn-primary' : 'btn-outline-secondary'"
          :aria-pressed="tenantToolsTab === 'copy'"
          @click="tenantToolsTab = 'copy'"
        >
          Copy tenant
        </button>
      </div>
      <TenantProduction
        v-if="tenantToolsTab === 'version'"
        :request="request"
        :open="productionOpen"
        embedded
        @busy="tenantToolsBusy = $event"
        @close="productionOpen = false"
      />
      <TenantAdministration
        v-else
        :request="request"
        :open="productionOpen"
        embedded
        @busy="tenantToolsBusy = $event"
        @close="productionOpen = false"
      />
    </AppDialog>
    <a
      v-if="authenticated"
      href="#workspace-content"
      class="visually-hidden-focusable position-absolute top-0 start-0 p-3 bg-body z-3"
      @click.prevent="documentFocus()"
      >Skip to content</a
    >
    <div v-if="!managerPage" class="min-vh-100 bg-body-tertiary">
      <div
        v-if="authenticated && impersonation"
        class="alert alert-warning rounded-0 mb-0 sticky-top d-flex flex-wrap align-items-center gap-3"
        role="alert"
      >
        <span class="flex-grow-1"
          ><strong>Impersonating {{ impersonation.email }}</strong> · Signed in as
          {{ impersonation.impersonatorEmail }}. Actions are recorded as impersonated.</span
        >
        <AppButton
          :disabled="impersonationBusy"
          @click="stopImpersonating"
          class="btn-sm"
          type="submit"
          variant="dark"
          label="Stop impersonating"
        />
      </div>
      <div
        v-if="authenticated && impersonationError"
        class="alert alert-danger rounded-0 mb-0"
        role="alert"
      >
        {{ impersonationError }}
      </div>
      <div
        class="navbar workspace-header bg-body border-bottom px-3 px-lg-4 gap-3"
        aria-label="Workspace"
      >
        <div
          class="workspace-brand d-flex flex-column flex-sm-row align-items-sm-center gap-sm-3 me-auto overflow-hidden"
        >
          <a
            class="navbar-brand fw-semibold m-0 text-truncate"
            :href="authenticated ? '#access-requests' : '/'"
            ><IdentityBoxBrand
          /></a>
          <div v-if="authenticated" class="workspace-context">
            <span class="workspace-tenant text-body-secondary small text-truncate">{{
              tenantName
            }}</span>
            <span
              v-if="tenantMode !== 'production'"
              class="badge rounded-pill workspace-mode"
              :class="
                tenantMode === 'demo'
                  ? 'bg-primary-subtle text-primary-emphasis border border-primary-subtle'
                  : 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'
              "
            >
              <svg
                v-if="tenantMode === 'demo'"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <ellipse cx="12" cy="12" rx="4" ry="9" />
                <path d="M3 12h18" />
              </svg>
              {{ tenantMode === 'demo' ? 'Public demo' : 'Sandbox' }}
            </span>
          </div>
        </div>
        <div v-if="authenticated" class="workspace-actions" aria-label="Workspace actions">
          <div class="workspace-tools" role="group" aria-label="Workspace tools">
            <button
              v-if="!anonymousDemo && isAdmin && !impersonation"
              class="btn workspace-action"
              @click="productionOpen = true"
            >
              Copies &amp; versions
              <span
                v-if="upgradeAvailable"
                class="badge text-bg-primary ms-1"
                aria-label="A newer version is available"
                >Update available</span
              >
            </button>
            <IdentitySelector
              v-if="isAdmin && !impersonation && !anonymousDemo"
              class="workspace-impersonate"
              model-value=""
              :request="request"
              label="Impersonate user"
              title="Choose an identity to impersonate"
              clear-on-select
              :disabled="impersonationBusy"
              @select="impersonate"
            >
              <template #action-label>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  aria-hidden="true"
                >
                  <circle cx="9" cy="8" r="3" />
                  <path d="M3 20v-2a6 6 0 0 1 12 0v2M17 8l4 4-4 4M15 12h6" />
                </svg>
                Impersonate
              </template>
            </IdentitySelector>
            <button
              class="btn workspace-action d-lg-none"
              :aria-expanded="mobileMenuOpen"
              aria-controls="workspace-navigation"
              @click="mobileMenuOpen = !mobileMenuOpen"
            >
              Menu
            </button>
            <a v-if="!impersonation" class="btn workspace-action" href="/"
              ><svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <rect x="4" y="3" width="16" height="18" rx="2" />
                <path d="M8 7h2m4 0h2M8 11h2m4 0h2M10 21v-6h4v6" /></svg
              >Tenant manager</a
            >
            <button
              v-if="!anonymousDemo"
              class="btn workspace-action"
              @click="mcpConnectionOpen = true"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <path
                  d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M13 17a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1"
                  transform="translate(0 -1) scale(.95)"
                />
              </svg>
              API &amp; AI connections
            </button>
          </div>
          <button
            v-if="anonymousDemo"
            class="btn btn-primary workspace-demo-action"
            @click="demoPrompt = true"
          >
            Make this yours
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <path d="M5 12h14m-5-5 5 5-5 5" />
            </svg>
          </button>
          <McpConnection
            :request="request"
            :open="mcpConnectionOpen"
            @close="mcpConnectionOpen = false"
          />
          <button
            v-if="!anonymousDemo"
            class="btn workspace-action workspace-logout"
            @click="logout"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <path d="M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M14 8l4 4-4 4M8 12h13" />
            </svg>
            Log out
          </button>
        </div>
      </div>
      <div class="d-lg-flex">
        <aside
          v-if="authenticated"
          id="workspace-navigation"
          class="workspace-sidebar bg-body border-end p-3 d-lg-flex flex-column"
          :class="mobileMenuOpen ? 'd-flex' : 'd-none'"
        >
          <nav
            v-if="isAdmin"
            class="nav nav-pills flex-nowrap border rounded p-1 mb-3"
            aria-label="Workspace area"
          >
            <button
              v-for="area in ['work', 'admin'] as const"
              :key="area"
              type="button"
              class="nav-link flex-fill small px-2"
              :class="{ active: currentPage.area === area }"
              :aria-pressed="currentPage.area === area"
              @click="switchArea(area)"
            >
              {{ area === 'work' ? 'My work' : 'Administration' }}
            </button>
          </nav>
          <WorkspaceNavigation
            :area="currentPage.area"
            :section="section"
            @navigate="mobileMenuOpen = false"
          />
          <div class="small text-body-secondary border-top pt-3">
            {{
              currentPage.area === 'admin'
                ? 'Manage this workspace'
                : 'Your requests and assigned work'
            }}
          </div>
        </aside>
        <main
          id="workspace-content"
          tabindex="-1"
          class="workspace-content flex-grow-1 focus-ring shadow-none"
        >
          <nav
            v-if="authenticated"
            aria-label="Breadcrumb"
            class="border-bottom bg-body px-3 px-lg-4 py-3"
          >
            <ol class="breadcrumb small mb-0">
              <li class="breadcrumb-item">{{ areaTitle }}</li>
              <li v-if="currentPage.group !== areaTitle" class="breadcrumb-item">
                {{ currentPage.group }}
              </li>
              <li class="breadcrumb-item active" aria-current="page">{{ currentPage.label }}</li>
            </ol>
          </nav>
          <section v-if="!authenticated" class="container-fluid entry-page px-3 px-lg-4 py-5">
            <div class="row justify-content-center">
              <div class="entry-login-column">
                <p class="entry-eyebrow text-center">Limosa Identitybox · Workspace access</p>
                <h1 class="fs-2 fw-semibold mb-4 text-center">
                  {{ !tenantId ? 'Select a tenant' : 'Welcome back' }}
                </h1>
                <p v-if="checking">Checking your session…</p>
                <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
                <p v-if="notice" class="alert alert-success" role="status">{{ notice }}</p>
                <template v-if="!checking">
                  <form
                    v-if="!tenantId && development"
                    class="card p-3 mb-3 d-flex flex-column gap-3"
                    @submit.prevent="selectTenant"
                  >
                    <div>
                      <label class="form-label" for="tenant">Workspace tenant</label>
                      <p>Choose your development tenant.</p>
                    </div>
                    <div class="d-flex flex-column flex-sm-row gap-2 flex-grow-1">
                      <select class="form-select" id="tenant" v-model="tenantInput" required>
                        <option disabled value="">Select a tenant</option>
                        <option v-for="tenant in tenants" :key="tenant.id" :value="tenant.id">
                          {{ tenant.name }}
                        </option></select
                      ><AppButton type="submit" variant="primary" label="Continue" />
                    </div>
                  </form>
                  <p v-else-if="!tenantId">
                    Open the tenant-specific URL provided by your administrator.
                  </p>
                  <div v-else class="card entry-panel p-4 p-sm-5">
                    <h2 class="fs-5 fw-semibold mb-2">Sign in to your workspace</h2>
                    <p class="text-body-secondary mb-4">Use your work account to continue.</p>
                    <div v-if="loginProviders.length" class="d-grid gap-2 mb-3">
                      <button
                        v-for="provider in loginProviders"
                        :key="provider.id"
                        class="btn btn-outline-primary"
                        :disabled="loading"
                        @click="providerLogin(provider.id)"
                      >
                        Continue with {{ provider.name }}
                      </button>
                    </div>
                    <div v-if="loginProviders.length" class="entry-divider mb-4">
                      <span>or use email</span>
                    </div>
                    <form class="d-grid gap-3" @submit.prevent="login(false)">
                      <p class="small text-body-secondary mb-0">
                        We’ll send a sign-in link to your email address.
                      </p>
                      <label class="form-label fw-medium mb-0" for="email">Email address</label
                      ><input
                        class="form-control"
                        id="email"
                        v-model="email"
                        type="email"
                        autocomplete="email"
                        required
                        maxlength="254"
                      />
                      <AppButton
                        :disabled="loading"
                        type="submit"
                        variant="primary"
                        :label="loading ? 'Please wait…' : 'Send magic link'"
                      />
                      <AppButton
                        v-if="development"
                        :disabled="loading || !email.trim()"
                        @click="login(true)"
                        label="Development: log in directly"
                      />
                    </form>
                  </div>
                </template>
              </div>
            </div>
          </section>
          <component
            v-if="authenticated && (currentPage.area === 'work' || isAdmin)"
            :is="workspacePages[section].component"
            :key="section"
            :request="request"
            v-bind="workspaceProps"
          />
        </main>
      </div>
    </div>
  </template>
</template>

<style scoped>
.workspace-header {
  min-height: 4.75rem;
  flex-wrap: wrap;
}
.workspace-brand {
  min-width: 0;
}
.workspace-context {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
}
.workspace-tenant {
  min-width: 0;
}
.workspace-mode {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  flex-shrink: 0;
  padding: 0.4rem 0.65rem;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.2;
}
.workspace-demo-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  min-height: 3rem;
  padding: 0.625rem 1rem;
  border-radius: 0.75rem;
  font-size: 0.875rem;
  font-weight: 600;
  white-space: nowrap;
}
.workspace-demo-action svg {
  flex-shrink: 0;
}
.workspace-actions,
.workspace-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.25rem;
}
.workspace-actions {
  gap: 0.75rem;
}
.workspace-tools {
  padding: 0.25rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.75rem;
  background: var(--bs-tertiary-bg);
}
.workspace-action,
.workspace-impersonate :deep(> button) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 2.5rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--bs-body-color);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  box-shadow: none;
}
.workspace-action:hover,
.workspace-impersonate :deep(> button:hover:not(:disabled)) {
  background: var(--bs-body-bg);
  border-color: var(--bs-border-color);
  color: var(--bs-emphasis-color);
}
.workspace-demo-action:focus-visible,
.workspace-action:focus-visible,
.workspace-impersonate :deep(> button:focus-visible) {
  outline: 2px solid var(--bs-primary);
  outline-offset: 2px;
}
.workspace-action svg,
.workspace-impersonate :deep(> button svg) {
  width: 1.125rem;
  height: 1.125rem;
  flex-shrink: 0;
}
.workspace-logout {
  color: var(--bs-secondary-color);
}
@media (max-width: 767.98px) {
  .workspace-actions {
    width: 100%;
    gap: 0.5rem;
  }
  .workspace-demo-action {
    margin-left: auto;
  }
}
</style>
