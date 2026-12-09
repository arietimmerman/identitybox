import { EntityManager } from 'typeorm';
import { addAttributes, baseCatalog, Catalog } from './query';

/** Tenant-specific allowlist shared by reports, directories and assignment rules. */
export async function queryCatalog(m: EntityManager, tenant: string): Promise<Catalog> {
  const catalog = baseCatalog();
  addAttributes(
    catalog,
    await m.query(
      'SELECT identity_type,key,display_name,data_type,multi_valued FROM identity_attribute_definitions WHERE tenant_id=$1 ORDER BY identity_type,display_name',
      [tenant],
    ),
  );
  return catalog;
}
