import { createInterface } from 'node:readline/promises';
import { createTenant, parseTenantCreateArgs } from './modules/tenants/tenant-create';
import { adminSource } from './platform/database/data-source';
import { Tenant } from './platform/database/tenant.entity';

export async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!['migrate', 'tenant:create', 'tenant:list', 'tenant:publish-demo'].includes(command))
    throw new Error(
      'Usage: migrate | tenant:create <name> <email> [--demo|--no-demo] | tenant:list | tenant:publish-demo <tenant-id> <admin-user-id>',
    );
  const options = command === 'tenant:create' ? parseTenantCreateArgs(args) : null;
  if (options && options.demo === undefined && process.stdin.isTTY && process.stdout.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await prompt.question(
        'Populate with demo data (200 identities, 3 applications, 10 attributes, 20 roles, 96 access requests)? [y/N] ',
      );
      options.demo = ['y', 'yes'].includes(answer.trim().toLowerCase());
    } finally {
      prompt.close();
    }
  }
  const source = await adminSource().initialize();
  try {
    if (command === 'migrate') {
      const [hosting] = await source.query(
        "SELECT to_regclass('public.tenant_deployments') AS present",
      );
      if (hosting.present && (await source.showMigrations())) {
        const [retained] = await source.query(
          "SELECT EXISTS(SELECT 1 FROM tenant_deployments d JOIN tenants t ON t.id=d.tenant_uuid WHERE d.state IN ('moving','failed','dedicated')) AS present",
        );
        if (retained.present)
          throw new Error(
            'Recover or archive retained tenant deployments before migrating the shared database',
          );
      }
      const migrations = await source.runMigrations({ transaction: 'all' });
      console.log(`Applied ${migrations.length} migration(s).`);
    } else if (command === 'tenant:publish-demo') {
      if (args.length !== 2) throw new Error('Provide tenant ID and tenant administrator user ID');
      await source.transaction(async (m) => {
        await m.query(
          "SELECT set_config('app.tenant_id',$1,true), set_config('app.actor',$2,true)",
          args,
        );
        await m.query("SELECT change_tenant_mode_internal($1,$2,'demo')", args);
      });
      console.log('Tenant published as demo.');
    } else if (command === 'tenant:list') {
      console.table(await source.getRepository(Tenant).find({ order: { name: 'ASC' } }));
    } else {
      const tenant = await createTenant(
        source,
        options!.name,
        options!.email,
        options!.demo ?? false,
      );
      console.log(JSON.stringify(tenant, null, 2));
    }
  } finally {
    await source.destroy();
  }
}

void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
