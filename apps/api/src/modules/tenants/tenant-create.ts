import { isEmail } from 'class-validator';
import { DataSource } from 'typeorm';
import { Tenant } from '../../platform/database/tenant.entity';
import { populateDemo } from './demo-data';

export function parseTenantCreateArgs(args: string[]) {
  if (args.some((arg) => arg.startsWith('--') && !['--demo', '--no-demo'].includes(arg)))
    throw new Error('Unknown option. Use --demo or --no-demo.');
  if (args.includes('--demo') && args.includes('--no-demo'))
    throw new Error('Choose either --demo or --no-demo.');
  const positional = args.filter((arg) => !['--demo', '--no-demo'].includes(arg));
  const email = (positional.pop() ?? '').trim().toLowerCase(),
    name = positional.join(' ').trim();
  if (!isEmail(email) || email.length > 254)
    throw new Error(
      'Provide the initial user email: tenant:create <name> <email> [--demo|--no-demo]',
    );
  if (!name || name.length > 120) throw new Error('Tenant name must contain 1–120 characters');
  return {
    name,
    email,
    demo: args.includes('--demo') ? true : args.includes('--no-demo') ? false : undefined,
  };
}

export function createTenant(source: DataSource, name: string, email: string, demo = false) {
  return source.transaction(async (manager) => {
    await manager.query("SELECT set_config('app.actor', 'cli:tenant-create', true)");
    const tenant = await manager.save(Tenant, manager.create(Tenant, { name }));
    await manager.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
    const [owner] = await manager.query(
      'INSERT INTO users (tenant_id, email) VALUES ($1, $2) RETURNING id',
      [tenant.id, email],
    );
    await manager.query('SELECT initialize_platform_application($1,$2)', [tenant.id, owner.id]);
    const demoData = demo ? await populateDemo(manager, tenant.id) : undefined;
    return { ...tenant, userEmail: email, ...(demoData ? { demoData } : {}) };
  });
}

/** The bootstrap validates manager ownership; demo population shares its transaction and RLS context. */
export function createManagedTenant(source: DataSource, hash: string, name: string, demo = false) {
  return source.transaction(async (manager) => {
    const [tenant] = await manager.query('SELECT * FROM manager_tenants($1,$2)', [hash, name]);
    const demoData = demo ? await populateDemo(manager, tenant.id) : undefined;
    return { ...tenant, ...(demoData ? { demoData } : {}) };
  });
}
