export type DemoIntent = { tenantId: string; name: string; hash: string; expiresAt: number };
const key = 'identitybox.demo-intent';
function stores(): Storage[] {
  const result: Storage[] = [];
  try {
    result.push(sessionStorage);
  } catch {
    /* Storage may be disabled. */
  }
  try {
    result.push(localStorage);
  } catch {
    /* Cross-tab continuation is optional. */
  }
  return result;
}
export function saveDemoIntent(value: Omit<DemoIntent, 'expiresAt'>) {
  const encoded = JSON.stringify({ ...value, expiresAt: Date.now() + 30 * 60 * 1000 });
  for (const store of stores())
    try {
      store.setItem(key, encoded);
    } catch {
      /* Continue to login. */
    }
}
export function readDemoIntent(): DemoIntent | null {
  for (const store of stores())
    try {
      const value = JSON.parse(store.getItem(key) ?? 'null');
      if (
        value &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.tenantId) &&
        typeof value.name === 'string' &&
        value.name.length <= 120 &&
        typeof value.hash === 'string' &&
        value.hash.length <= 2000 &&
        (!value.hash || /^#[a-z][a-z0-9-]*(?:\?[^#]*)?$/.test(value.hash)) &&
        typeof value.expiresAt === 'number' &&
        value.expiresAt > Date.now()
      )
        return value;
    } catch {
      /* Ignore invalid continuation data. */
    }
  return null;
}
export function clearDemoIntent() {
  for (const store of stores())
    try {
      store.removeItem(key);
    } catch {
      /* Storage may be disabled. */
    }
}
