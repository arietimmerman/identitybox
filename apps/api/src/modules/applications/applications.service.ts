import { tenantRuntime } from '../../platform/database/tenant-runtime';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { objectTypes } from '../../contracts/application-object-types';
import {
  attributeSyncPolicies,
  defaultAccountType,
  hasEnabledSyncTargets,
  lifecyclePolicies,
  provisioningPolicies,
} from '../../contracts/provisioning-policies';
import { lockGovernance } from '../../platform/database/governance-lock';
import { validateIdentityOwnership } from '../identities/identity-ownership';
import { validateOwner } from '../../platform/database/ownership-validation';
import { TenantContext } from '../../platform/database/tenant-context';
import {
  credentialTarget,
  encryptCredentialReference,
  resolveApplicationCredential,
} from '../../platform/security/credential-provider';
import { encryptSecret } from '../../platform/security/oidc-security';
import {
  IdentityAttributeMapping,
  IdentityType,
} from '../identities/identity-configuration.entities';
import { Provisioning } from '../provisioning/provisioning.service';
import { Roles as RoleAssignments } from '../roles/roles.service';
import { inferAccountSchema, validateAccountSchema } from './account-schema';
import { Account } from './account.entities';
import { Application } from './application.entity';
import { ApplicationBody } from './applications.dto';
import { conflict } from './applications.errors';
import { AuthoritativeSources, validateAuthoritativeSource } from './authoritative-source.service';
import { createConnector, validateConfig } from './connectors/connectors.registry';
import { validateSnapshot } from './connectors/definitions/webservices/operations';
import { validateNamedConnectionChanges } from './connectors/named-connections';
import { Correlations, validateCorrelation } from './correlation.service';
import { exportInventoryPage } from './inventory-export';
import { publishInventory } from './inventory-persistence';
import { InventoryStage } from './inventory-stage';

@Injectable()
export class Applications {
  constructor(
    private readonly context: TenantContext,
    private readonly correlations: Correlations,
    private readonly authoritativeSources: AuthoritativeSources,
    private readonly roleAssignments: RoleAssignments,
    private readonly provisioning: Provisioning,
  ) {}
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async find(m: EntityManager, tenant: string, id: string, lock = false) {
    const app = await m.findOne(Application, {
      where: { tenantId: tenant, id },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }
  exportInventory(tenant: string, actor: string, id: string, kind: string, after?: string) {
    return this.run(tenant, actor, async (m) =>
      exportInventoryPage(m, tenant, await this.find(m, tenant, id), kind, after),
    );
  }
  async save(tenant: string, actor: string, body: ApplicationBody, id?: string) {
    if (body.credentialReference) credentialTarget(tenant, body.credentialReference);
    if (body.credentialReference && body.clientSecret)
      throw new BadRequestException('Choose a local credential or an external reference');
    if (body.accountSchema !== undefined) validateAccountSchema(body.accountSchema);
    if (body.correlationConfig !== undefined) validateCorrelation(body.correlationConfig);
    if (body.authoritativeSource !== undefined)
      validateAuthoritativeSource(body.authoritativeSource);
    validateConfig(body.connectorType, body.connectorConfig);
    if (!body.name.trim()) throw new BadRequestException('Application name is required');
    if (
      body.connectorType === 'csv' &&
      (body.clientSecret || body.credentialReference) &&
      !createConnector(body.connectorType, body.connectorConfig, { tenant, actor, secret: '' })
        .requiresCredential
    )
      throw new BadRequestException('Import-only CSV applications do not use client secrets');
    try {
      return await this.run(tenant, actor, async (m) => {
        if (
          tenantRuntime.getStore()?.mode === 'demo' &&
          (!['csv', 'platform'].includes(body.connectorType) ||
            body.clientSecret ||
            body.credentialReference ||
            (body.connectorConfig as any).provisioning)
        )
          throw new BadRequestException(
            'Stop public demo access before configuring external integrations or credentials',
          );
        await lockGovernance(m, tenant);
        let app = id
          ? await this.find(m, tenant, id, true)
          : m.create(Application, { tenantId: tenant });
        if (body.connectorType === 'platform' && (!id || app.connectorType !== 'platform'))
          throw new BadRequestException('The platform application is created automatically');
        if (
          app.connectorType === 'platform' &&
          (body.status !== 'active' ||
            body.authoritativeSource ||
            (body.correlationConfig && body.correlationConfig.mode !== 'disabled') ||
            body.clientSecret ||
            body.credentialReference ||
            (body.missingAccountAction ?? app.missingAccountAction) !== 'keep')
        )
          throw new BadRequestException(
            'Platform connection and identity links are managed by Identitybox',
          );
        if (id && body.version !== app.version)
          throw new ConflictException('Application changed; reload before saving');
        if (id && app.connectorType && app.connectorType !== body.connectorType)
          throw new BadRequestException('Create a separate application to change connector type');
        if (id) {
          const nextTypes = objectTypes(body.connectorConfig);
          const removedAccounts = objectTypes(app.connectorConfig)
            .accounts.filter((t) => !nextTypes.accounts.some((n) => n.key === t.key))
            .map((t) => t.key);
          const removedEntitlements = objectTypes(app.connectorConfig)
            .entitlements.filter((t) => !nextTypes.entitlements.some((n) => n.key === t.key))
            .map((t) => t.key);
          const [used] = await m.query(
            `SELECT EXISTS(SELECT 1 FROM accounts WHERE tenant_id=$1 AND application_id=$2 AND account_type=ANY($3::text[])) OR EXISTS(SELECT 1 FROM authorizations WHERE tenant_id=$1 AND application_id=$2 AND (kind=ANY($4::text[]) OR provisioning_account_type=ANY($3::text[]))) OR EXISTS(SELECT 1 FROM role_authorizations ra JOIN authorizations a ON a.tenant_id=ra.tenant_id AND a.id=ra.authorization_id WHERE a.tenant_id=$1 AND a.application_id=$2 AND ra.account_type=ANY($3::text[])) AS used`,
            [tenant, id, removedAccounts, removedEntitlements],
          );
          if (used.used)
            throw new BadRequestException(
              'Types with existing inventory cannot be removed; keep their key and change the display name instead',
            );
          if (
            [
              defaultAccountType(app.provisioningPolicy),
              ...[
                ...provisioningPolicies(app.provisioningPolicy).filter((policy) => policy.enabled),
                ...lifecyclePolicies(app.provisioningPolicy),
                ...attributeSyncPolicies(app.provisioningPolicy).filter(hasEnabledSyncTargets),
              ].map((policy) => policy.accountType),
            ].some((key) => !nextTypes.accounts.some((type) => type.key === key))
          )
            throw new BadRequestException(
              'Change the provisioning account type before removing it',
            );
          if (removedAccounts.length)
            app.provisioningPolicy = {
              ...app.provisioningPolicy,
              attributeSyncPolicies: attributeSyncPolicies(app.provisioningPolicy).filter(
                (policy) => !removedAccounts.includes(policy.accountType),
              ),
              accountPolicies: provisioningPolicies(app.provisioningPolicy).filter(
                (policy) => !removedAccounts.includes(policy.accountType),
              ),
            };
        }
        validateNamedConnectionChanges(tenant, app.connectorConfig, body.connectorConfig);
        if (id && app.connectorType) {
          const context = { tenant, actor, secret: '' };
          const previous = createConnector(app.connectorType, app.connectorConfig, context);
          const next = createConnector(body.connectorType, body.connectorConfig, context);
          if (
            previous.sourceIdentity !== next.sourceIdentity ||
            (previous.provisioningDestination &&
              previous.provisioningDestination !== next.provisioningDestination)
          )
            throw new BadRequestException(
              'Create a separate application to change the connector destination',
            );
        }
        await validateOwner(m, tenant, body, 'Application');
        Object.assign(app, {
          name: body.name.trim(),
          description: body.description ?? null,
          ownerIdentityId:
            body.ownerIdentityId === undefined && body.ownerWorkgroupId === undefined
              ? app.ownerIdentityId
              : (body.ownerIdentityId ?? null),
          ownerWorkgroupId:
            body.ownerIdentityId === undefined && body.ownerWorkgroupId === undefined
              ? app.ownerWorkgroupId
              : (body.ownerWorkgroupId ?? null),
          status: body.status,
          connectorType: body.connectorType,
          connectorConfig: body.connectorConfig,
          missingAccountAction: body.missingAccountAction ?? app.missingAccountAction ?? 'delete',
          missingAccountThresholdPercent:
            body.missingAccountThresholdPercent === undefined
              ? (app.missingAccountThresholdPercent ?? null)
              : body.missingAccountThresholdPercent,
        });
        const validateSource = async (
          source: NonNullable<ApplicationBody['authoritativeSource']>,
        ) => {
          const sourceType = await m.findOneBy(IdentityType, {
            tenantId: tenant,
            key: source.identityType,
          });
          if (!sourceType) throw new BadRequestException('Unknown authoritative identity type');
          await validateIdentityOwnership(m, tenant, source, {
            ...sourceType,
            requireOwner: false,
          });
        };
        if (body.authoritativeSource !== undefined) {
          if (
            body.authoritativeSource &&
            !(await m.existsBy(IdentityType, {
              tenantId: tenant,
              key: body.authoritativeSource.identityType,
            }))
          )
            throw new BadRequestException('Identity type not found');
          if (
            app.authoritativeSource &&
            body.authoritativeSource &&
            app.authoritativeSource.identityType !== body.authoritativeSource.identityType
          )
            throw new BadRequestException('Disable the source before changing its identity type');
          if (body.authoritativeSource) await validateSource(body.authoritativeSource);
          app.authoritativeSource = body.authoritativeSource;
        }
        if (body.accountSchema !== undefined) {
          const known = objectTypes(body.connectorConfig).accounts;
          if (
            body.accountSchema.some((type) => !known.some((item) => item.key === type.accountType))
          )
            throw new BadRequestException('Unknown account schema type');
          app.accountSchema = body.accountSchema;
        }
        for (const type of objectTypes(app.connectorConfig).accounts) {
          if (type.identitySource) {
            await validateSource(type.identitySource);
            if (
              !(await m.existsBy(IdentityType, {
                tenantId: tenant,
                key: type.identitySource.identityType,
              }))
            )
              throw new BadRequestException('Unknown authoritative identity type');
            if (
              type.identityTypes?.length &&
              !type.identityTypes.includes(type.identitySource.identityType)
            )
              throw new BadRequestException('Identity source must use a compatible identity type');
          }
          for (const key of type.identityTypes ?? [])
            if (!(await m.existsBy(IdentityType, { tenantId: tenant, key })))
              throw new BadRequestException('Unknown compatible identity type');
        }
        app.correlationConfig = body.correlationConfig ??
          app.correlationConfig ?? { mode: 'disabled' };
        app = await m.save(Application, app);
        const connector = createConnector(body.connectorType, body.connectorConfig, {
          tenant,
          actor,
          secret: '',
        });
        if (connector.usesRuntimeCredential) {
          connector.validateRuntimeCredential();
          if (body.clientSecret || body.credentialReference)
            throw new BadRequestException(
              'This connector authenticates at runtime and does not use a stored credential',
            );
          await m.query(
            'DELETE FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
            [tenant, app.id],
          );
        }
        if (body.clientSecret || body.credentialReference)
          await m.query(
            `INSERT INTO application_secrets(tenant_id,application_id,ciphertext) VALUES($1,$2,$3)
        ON CONFLICT(tenant_id,application_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext`,
            [
              tenant,
              app.id,
              body.credentialReference
                ? encryptCredentialReference(tenant, app.id, body.credentialReference)
                : encryptSecret(body.clientSecret!, `application:${tenant}:${app.id}`),
            ],
          );
        if (
          createConnector(body.connectorType, body.connectorConfig, { tenant, actor, secret: '' })
            .requiresCredential &&
          !(
            await m.query(
              'SELECT id FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
              [tenant, app.id],
            )
          ).length
        )
          throw new BadRequestException('Configure the application credential');
        return app;
      });
    } catch (error) {
      conflict(error);
    }
  }
  async previewAccounts(tenant: string, actor: string, id: string, csv?: string) {
    const { app, credential } = await this.run(tenant, actor, async (m) => {
      const app = await this.find(m, tenant, id);
      if (!app.connectorType || app.status !== 'active')
        throw new BadRequestException('Activate and configure the application first');
      const [credential] = await m.query(
        'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
        [tenant, id],
      );
      return { app, credential };
    });
    if (app.connectorType !== 'csv' && csv !== undefined)
      throw new BadRequestException('Remote applications do not accept CSV uploads');
    const accounts =
      (app.connectorType === 'csv' && csv === undefined) || app.connectorType === 'platform'
        ? await this.run(tenant, actor, async (m) => {
            const rows: Account[] = [];
            for (const type of objectTypes(app.connectorConfig).accounts)
              rows.push(
                ...(await m.find(Account, {
                  where: { tenantId: tenant, applicationId: id, accountType: type.key },
                  order: { id: 'ASC' },
                  take: 100,
                })),
              );
            return rows;
          })
        : await createConnector(app.connectorType!, app.connectorConfig, {
            tenant,
            actor,
            secret: credential
              ? await this.run(tenant, actor, () =>
                  resolveApplicationCredential(
                    credential.ciphertext,
                    `application:${tenant}:${id}`,
                  ),
                )
              : '',
            database: (work) => this.run(tenant, actor, work),
          }).sampleAccounts(csv);
    return { items: accounts.slice(0, 100), limit: 100, sampled: true, version: app.version };
  }
  async testConnection(tenant: string, actor: string, id: string, csv?: string) {
    const sample = await this.previewAccounts(tenant, actor, id, csv);
    return {
      success: true,
      sampledAccounts: sample.items.length,
      note: 'Account sampling succeeded. This does not verify all entitlements, full aggregation or provisioning permissions.',
    };
  }
  async detectSchema(tenant: string, actor: string, id: string, csv?: string) {
    const { items: accounts, version } = await this.previewAccounts(tenant, actor, id, csv);
    if (!accounts.length)
      throw new BadRequestException(
        'No accounts found to detect. Upload a CSV sample or aggregate accounts first.',
      );
    return this.run(tenant, actor, async (m) => {
      const current = await this.find(m, tenant, id, true);
      if (current.version !== version)
        throw new ConflictException('Application changed; reload before detecting schema');
      current.accountSchema = inferAccountSchema(accounts, current.accountSchema ?? []);
      return { application: await m.save(Application, current), sampledAccounts: accounts.length };
    });
  }
  async aggregate(
    tenant: string,
    actor: string,
    id: string,
    csv?: string,
    taskId?: string,
    taskVersion?: number,
  ) {
    let start: { app: Application; secret?: string; runId: string };
    try {
      start = await this.run(tenant, actor, async (m) => {
        const app = await this.find(m, tenant, id, true);
        if (app.status !== 'active' || !app.connectorType)
          throw new BadRequestException(
            'Activate and configure the application before aggregating',
          );
        if (app.connectorType === 'csv' && typeof csv !== 'string')
          throw new BadRequestException('Upload a CSV file');
        if (app.connectorType !== 'csv' && csv !== undefined)
          throw new BadRequestException('Remote applications do not accept CSV uploads');
        const [run] = await m.query(
          'INSERT INTO aggregation_runs(tenant_id,application_id,application_version) VALUES($1,$2,$3) RETURNING id',
          [tenant, id, app.version],
        );
        if (taskId) {
          // Version fencing prevents a worker whose lease was replaced from publishing results.
          const [, affected] = await m.query(
            "UPDATE aggregation_tasks SET run_id=$3 WHERE tenant_id=$1 AND id=$2 AND status='running' AND version=$4",
            [tenant, taskId, run.id, taskVersion],
          );
          if (affected !== 1) throw new ConflictException('Aggregation task claim changed');
        }
        const [credential] = await m.query(
          'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
          [tenant, id],
        );
        return { app, secret: credential?.ciphertext, runId: run.id };
      });
    } catch (error) {
      conflict(error);
    }
    try {
      const { app } = start;
      const stage = new InventoryStage(tenant, start.runId, (work) =>
        this.run(tenant, actor, work),
      );
      const connector = createConnector(app.connectorType!, app.connectorConfig, {
        tenant,
        actor,
        database: (work) => this.run(tenant, actor, work),
        secret: start.secret
          ? await this.run(tenant, actor, () =>
              resolveApplicationCredential(start.secret!, `application:${tenant}:${id}`),
            )
          : '',
      });
      for await (const batch of connector.aggregate(csv, () => stage.accounts())) {
        validateSnapshot(batch, app.connectorConfig, false);
        await stage.write(batch);
      }
      const types = objectTypes(app.connectorConfig);
      const correlation = app.correlationConfig ?? { mode: 'disabled' as const };
      return await this.run(tenant, actor, async (m) => {
        await lockGovernance(m, tenant);
        const current = await this.find(m, tenant, id, true);
        const [run] = await m.query(
          'SELECT status FROM aggregation_runs WHERE id=$1 AND tenant_id=$2 FOR UPDATE',
          [start.runId, tenant],
        );
        if (current.version !== app.version || run.status !== 'running')
          throw new ConflictException('Configuration changed or run expired; retry aggregation');
        if (taskId) {
          const [claim] = await m.query(
            "SELECT id FROM aggregation_tasks WHERE tenant_id=$1 AND id=$2 AND run_id=$3 AND status='running' AND version=$4 FOR UPDATE",
            [tenant, taskId, start.runId, taskVersion! + 1],
          );
          if (!claim) throw new ConflictException('Aggregation task claim changed');
        }
        await m.query("SET LOCAL statement_timeout = '30min'");
        const publishedMemberships = await publishInventory(m, tenant, id, app, start.runId);
        const samples: import('./connectors/connector.types').SourceAccount[] = [];
        const sampleCounts = new Map<string, number>();
        for await (const accounts of stage.accounts(m))
          for (const account of accounts) {
            const key = account.accountType ?? 'user';
            if ((sampleCounts.get(key) ?? 0) >= 100) continue;
            sampleCounts.set(key, (sampleCounts.get(key) ?? 0) + 1);
            samples.push(account);
          }
        current.accountSchema = inferAccountSchema(samples, current.accountSchema ?? []);
        await m.save(Application, current);
        if (app.connectorType === 'platform')
          await m.query(
            `UPDATE accounts a SET identity_id=u.identity_id
          FROM users u WHERE a.tenant_id=$1 AND a.application_id=$2 AND u.tenant_id=a.tenant_id AND a.external_id=u.id::text`,
            [tenant, id],
          );
        const identityResult = { created: 0, updated: 0 };
        const correlationResult = { linked: 0, ambiguous: 0, unmatched: 0 };
        for await (const accounts of stage.accounts(m)) {
          for (const type of types.accounts) {
            const selected = accounts.filter(
              (account) => (account.accountType ?? 'user') === type.key,
            );
            if (!selected.length) continue;
            const source =
              type.identitySource ?? (type.key === 'user' ? app.authoritativeSource : null);
            if (source) {
              const sourceApp = {
                ...app,
                authoritativeSource: { ...source, accountType: type.key },
              } as Application;
              const mapping = await m.findOneBy(IdentityAttributeMapping, {
                tenantId: tenant,
                applicationId: id,
                identityType: source.identityType,
              });
              const prepared = await this.authoritativeSources.prepare(
                tenant,
                actor,
                sourceApp,
                selected,
                mapping,
              );
              const result = await this.authoritativeSources.apply(m, tenant, sourceApp, prepared);
              identityResult.created += result.created;
              identityResult.updated += result.updated;
            }
            if (type.correlate ?? type.key === 'user') {
              const config = type.correlation ?? correlation;
              const keys = await this.correlations.keys(tenant, actor, config, selected);
              const result = await this.correlations.apply(m, tenant, id, config, keys, {
                accounts: [type],
                entitlements: types.entitlements,
              });
              correlationResult.linked += result.linked;
              correlationResult.ambiguous += result.ambiguous;
              correlationResult.unmatched += result.unmatched;
            }
          }
        }
        const counts = await stage.counts(m);
        // Identity changes enqueue role evaluation through database triggers.
        const [result] = await m.query(
          `UPDATE aggregation_runs SET status='succeeded',account_count=$2,authorization_count=$3,membership_count=$4,correlation=$5::jsonb,identities=$6::jsonb,finished_at=now() WHERE id=$1 RETURNING *`,
          [
            start.runId,
            counts.accounts,
            counts.authorizations,
            publishedMemberships,
            JSON.stringify(correlationResult),
            JSON.stringify(identityResult),
          ],
        );
        await m.query('DELETE FROM aggregation_stage WHERE tenant_id=$1 AND run_id=$2', [
          tenant,
          start.runId,
        ]);
        return {
          ...result[0],
          id: start.runId,
          correlation: correlationResult,
          identities: identityResult,
        };
      });
    } catch (error) {
      // Never persist upstream payloads, credentials or raw database errors in run history.
      const message =
        error instanceof BadRequestException || error instanceof ConflictException
          ? error.message
          : 'Aggregation failed; check connectivity, credentials, permissions and source data';
      await this.run(tenant, actor, (m) =>
        m.query(
          "UPDATE aggregation_runs SET status='failed',error=$2,finished_at=now() WHERE id=$1 AND status='running'",
          [start.runId, message],
        ),
      );
      throw error;
    }
  }
}
