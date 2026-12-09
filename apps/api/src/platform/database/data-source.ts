import { databaseEntities } from './entities.registry';
import { config } from 'dotenv';
import 'reflect-metadata';
import { DataSource, DataSourceOptions } from 'typeorm';
import { workspacePath } from '../config/workspace-paths';
import { databaseMigrations } from './migrations.registry';

config({ path: workspacePath('.env') });

export function databaseOptions(admin = false): DataSourceOptions {
  const key = admin ? 'ADMIN_DATABASE_URL' : 'DATABASE_URL';
  const url = process.env[key];
  if (!url) throw new Error(`${key} is required. Copy .env.example to .env.`);
  return {
    type: 'postgres',
    url,
    entities: databaseEntities,
    migrations: databaseMigrations,
    extra: { max: process.env.DEDICATED_TENANT_ID || process.env.PRODUCT_RELEASE_LINE ? 3 : 10 },
    synchronize: false,
    migrationsRun: false,
  };
}

export const adminSource = () => new DataSource(databaseOptions(true));
