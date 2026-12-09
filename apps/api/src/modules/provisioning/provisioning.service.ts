import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  accountAcceptsIdentity,
  entitlementAcceptsAccount,
  objectTypes,
} from '../../contracts/application-object-types';
import {
  attributeSyncPolicies,
  compilePolicies,
  defaultAccountType,
  provisioningPolicies,
} from '../../contracts/provisioning-policies';
import { TenantContext } from '../../platform/database/tenant-context';
import { resolveApplicationCredential } from '../../platform/security/credential-provider';
import { TransformService } from '../../platform/transforms/service';
import { AccessRequestItem } from '../access-requests/access-request.entities';
import { Account, AccountAuthorization } from '../applications/account.entities';
import { Application } from '../applications/application.entity';
import { createConnector } from '../applications/connectors/connectors.registry';
import { provisionRemote } from '../applications/connectors/remote';
import { Authorization } from '../applications/entitlement.entities';
import { Identity } from '../identities/identity.entity';
import {
  desiredAuthorizations,
  executeRequestFulfillment,
  queueRequestFulfillment,
  verifyRequestFulfillment,
} from './access-fulfillment';
import { ProvisioningConfiguration } from './provisioning-configuration';
import { ProvisioningOperation } from './provisioning-operation.entity';
import type { ProvisioningOrigin } from './provisioning-origin';
import { Action } from './provisioning.policy';

@Injectable()
export class Provisioning {
  private readonly running = new Set<string>();
  constructor(
    private readonly context: TenantContext,
    private readonly transforms: TransformService,
    private readonly source: DataSource,
  ) {
    this.configuration = new ProvisioningConfiguration(context, transforms);
  }
  private readonly configuration: ProvisioningConfiguration;
  run<T>(tenant: string, actor: string, work: (m: EntityManager) => Promise<T>) {
    return this.context.run(tenant, undefined, work, actor);
  }
  async drain() {
    // Discovery exposes identifiers only; execution still uses tenant-scoped RLS.
    const tenants: { tenant_id: string }[] = await this.source.query(
      'SELECT * FROM due_provisioning_tenants()',
    );
    for (const tenant of tenants) await this.processTenant(tenant.tenant_id);
  }

  preview(...args: Parameters<ProvisioningConfiguration['preview']>) {
    return this.configuration.preview(...args);
  }
  savePolicy(...args: Parameters<ProvisioningConfiguration['savePolicy']>) {
    return this.configuration.savePolicy(...args);
  }

  async queueRequestIn(m: EntityManager, tenant: string, item: AccessRequestItem) {
    await queueRequestFulfillment(m, tenant, item);
  }
  async queueIn(
    m: EntityManager,
    tenant: string,
    app: Application,
    identity: Identity,
    origin: ProvisioningOrigin,
    action: ProvisioningOperation['action'] = 'reconcile',
  ) {
    if (app.status !== 'active' || !app.connectorType) return null;
    const resolver = compilePolicies(app.provisioningPolicy);
    let first: ProvisioningOperation | null = null;
    const types = new Set(
      (origin.type === 'attribute_sync'
        ? [...resolver.config.accountPolicies, ...resolver.config.attributeSyncPolicies]
        : resolver.config.accountPolicies
      ).map((p) => p.accountType),
    );
    for (const accountType of types) {
      const policy =
        origin.type === 'attribute_sync'
          ? resolver.update(identity.kind, accountType)
          : resolver.account(accountType);
      if (!policy) continue;
      if (
        origin.type === 'manual' &&
        action !== 'reconcile' &&
        policy.accountType !== defaultAccountType(app.provisioningPolicy)
      )
        continue;
      if (
        !policy.enabled ||
        !accountAcceptsIdentity(app.connectorConfig, policy.accountType, identity.kind)
      )
        continue;
      const operation = await m.save(
        ProvisioningOperation,
        m.create(ProvisioningOperation, {
          tenantId: tenant,
          applicationId: app.id,
          identityId: identity.id,
          action: origin.type === 'attribute_sync' ? 'update' : action,
          origin,
          payload: { accountType: policy.accountType },
        }),
      );
      if (!first)
        first = await m.findOneByOrFail(ProvisioningOperation, {
          tenantId: tenant,
          id: operation.id,
        });
    }
    return first;
  }
  async queueBatchIn(
    m: EntityManager,
    tenant: string,
    apps: Application[],
    identities: Identity[],
    origin: ProvisioningOrigin,
  ) {
    if (origin.type === 'attribute_sync') {
      for (const app of apps) {
        if (app.status !== 'active' || !app.connectorType) continue;
        const resolver = compilePolicies(app.provisioningPolicy);
        const accountTypes = new Set(
          [
            ...provisioningPolicies(app.provisioningPolicy),
            ...attributeSyncPolicies(app.provisioningPolicy),
          ].map((p) => p.accountType),
        );
        for (const accountType of accountTypes) {
          const operations = identities
            .filter((identity) => {
              const policy = resolver.update(identity.kind, accountType);
              return (
                policy?.enabled &&
                accountAcceptsIdentity(app.connectorConfig, accountType, identity.kind)
              );
            })
            .map((identity) => ({
              tenantId: tenant,
              applicationId: app.id,
              identityId: identity.id,
              origin,
              action: 'update' as const,
              payload: { accountType },
            }));
          if (operations.length) await m.insert(ProvisioningOperation, operations);
        }
      }
      return;
    }
    for (const app of apps) {
      if (app.status !== 'active' || !app.connectorType) continue;
      for (const policy of provisioningPolicies(app.provisioningPolicy)) {
        if (!policy.enabled) continue;
        const operations = identities
          .filter((identity) =>
            accountAcceptsIdentity(app.connectorConfig, policy.accountType, identity.kind),
          )
          .map((identity) => ({
            tenantId: tenant,
            applicationId: app.id,
            identityId: identity.id,
            origin,
            action: origin.type === 'attribute_sync' ? ('update' as const) : ('reconcile' as const),
            payload: { accountType: policy.accountType },
          }));
        if (operations.length) await m.insert(ProvisioningOperation, operations);
      }
    }
  }
  async queue(
    tenant: string,
    actor: string,
    identityId: string,
    applicationId: string,
    action: ProvisioningOperation['action'] = 'reconcile',
  ) {
    return this.run(tenant, actor, async (m) => {
      const [identity, app] = await Promise.all([
        m.findOneBy(Identity, { tenantId: tenant, id: identityId }),
        m.findOneBy(Application, { tenantId: tenant, id: applicationId }),
      ]);
      if (!identity) throw new BadRequestException('Identity not found');
      if (!app?.connectorType || app.status !== 'active')
        throw new BadRequestException('Application is not active and configured');
      if (!provisioningPolicies(app.provisioningPolicy).some((policy) => policy.enabled))
        throw new BadRequestException('Enable provisioning in the application policy first');
      return this.queueIn(
        m,
        tenant,
        app,
        identity,
        {
          type: 'manual',
          sourceId: identityId,
          reason: `Manually requested ${action}`,
          sourceVersion: identity.version,
        },
        action,
      );
    });
  }

  async operations(tenant: string, actor: string, appId: string) {
    return this.run(tenant, actor, async (m) => {
      if (!(await m.existsBy(Application, { tenantId: tenant, id: appId })))
        throw new BadRequestException('Application not found');
      return m.find(ProvisioningOperation, {
        where: { tenantId: tenant, applicationId: appId },
        order: { createdAt: 'DESC' },
        take: 100,
      });
    });
  }
  async retry(tenant: string, actor: string, id: string, applicationId: string) {
    await this.run(tenant, actor, async (m) => {
      const operation = await m.findOneBy(ProvisioningOperation, {
        tenantId: tenant,
        applicationId,
        id,
      });
      if (!operation) throw new BadRequestException('Provisioning operation not found');
      if (operation.inherited)
        throw new ConflictException('Inherited evidence cannot be retried; create a new operation');
      if (operation.status === 'running')
        throw new ConflictException('Provisioning operation is already running');
      operation.verifiedAt = null;
      operation.attestedAt = null;
      operation.attestedBy = null;
      operation.attestation = null;
      operation.status = 'queued';
      operation.fulfillment =
        operation.requestItemId || operation.certificationItemId ? 'pending' : 'unverified';
      operation.error = null;
      operation.attempts = 0;
      operation.nextAttemptAt = new Date();
      await m.save(operation);
    });
    return this.run(tenant, actor, (m) =>
      m.findOneByOrFail(ProvisioningOperation, { tenantId: tenant, id }),
    );
  }

  async processTenant(tenant: string) {
    if (this.running.has(tenant)) return;
    this.running.add(tenant);
    const lock = this.source.createQueryRunner();
    let locked = false;
    try {
      await lock.connect();
      const [result] = await lock.query(
        'SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired',
        [`provisioning:${tenant}`],
      );
      locked = result.acquired;
      if (!locked) return;
      // All provisioning workers serialize per tenant, including recovery and verification.
      await this.run(tenant, 'system:provisioning', (m) =>
        m.query(
          "UPDATE provisioning_operations SET status='queued',next_attempt_at=now() WHERE tenant_id=$1 AND status='running'",
          [tenant],
        ),
      );
      const verifying = await this.run(tenant, 'system:provisioning', (m) =>
        m.find(ProvisioningOperation, {
          where: { tenantId: tenant, fulfillment: 'awaiting_verification', inherited: false },
          order: { nextAttemptAt: 'ASC' },
          take: 10,
        }),
      );
      for (const operation of verifying)
        if (operation.nextAttemptAt <= new Date()) {
          try {
            await this.run(tenant, 'system:verification', async (m) => {
              const current = await m.findOneByOrFail(ProvisioningOperation, {
                tenantId: tenant,
                id: operation.id,
              });
              await verifyRequestFulfillment(m, tenant, current);
            });
          } catch {
            await this.run(tenant, 'system:verification', (m) =>
              m.update(
                ProvisioningOperation,
                { tenantId: tenant, id: operation.id },
                {
                  error:
                    'Verification failed; check connector permissions and source availability.',
                  nextAttemptAt: new Date(Date.now() + 60000),
                },
              ),
            );
          }
        }
      for (let count = 0; count < 10; count++) {
        const operation = await this.run(tenant, 'system:provisioning', async (m) => {
          const [row] = await m.query(
            `SELECT id FROM provisioning_operations WHERE tenant_id=$1 AND NOT inherited AND status IN ('queued','failed') AND attempts<8 AND next_attempt_at<=now() ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
            [tenant],
          );
          if (!row) return null;
          const op = await m.findOneByOrFail(ProvisioningOperation, {
            tenantId: tenant,
            id: row.id,
          });
          op.status = 'running';
          op.attempts++;
          op.error = null;
          if (op.requestItemId || op.certificationItemId) op.fulfillment = 'running';
          return m.save(op);
        });
        if (!operation) break;
        try {
          const snapshot = await this.run(tenant, 'system:provisioning', async (m) => {
            const app = await m.findOneByOrFail(Application, {
              tenantId: tenant,
              id: operation.applicationId,
            });
            const identity = await m.findOneByOrFail(Identity, {
              tenantId: tenant,
              id: operation.identityId!,
            });
            const accounts = await m.findBy(Account, {
              tenantId: tenant,
              applicationId: app.id,
              identityId: identity.id,
              accountType:
                typeof operation.payload.accountType === 'string'
                  ? operation.payload.accountType
                  : defaultAccountType(app.provisioningPolicy),
              ...(operation.origin.type === 'lifecycle' &&
              typeof operation.payload.accountId === 'string'
                ? { id: operation.payload.accountId }
                : {}),
            });
            const [credential] = await m.query(
              'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
              [tenant, app.id],
            );
            return {
              app,
              identity,
              accounts,
              secret: credential?.ciphertext as string | undefined,
            };
          });
          if (operation.requestItemId || operation.certificationItemId) {
            await this.run(tenant, 'system:provisioning', (m) =>
              executeRequestFulfillment(
                m,
                tenant,
                operation,
                (account) =>
                  this.execute(
                    tenant,
                    snapshot.app,
                    snapshot.identity,
                    account ?? null,
                    operation,
                    snapshot.secret,
                  ),
                (action, authorizationId, accountId) =>
                  this.recordConnectorAction(tenant, operation, action, authorizationId, accountId),
              ),
            );
          } else {
            if (snapshot.accounts.length > 1)
              throw new ConflictException(
                'Multiple accounts are linked; account selection is required',
              );
            await this.execute(
              tenant,
              snapshot.app,
              snapshot.identity,
              snapshot.accounts[0] ?? null,
              operation,
              snapshot.secret,
            );
            await this.run(tenant, 'system:provisioning', (m) =>
              m.update(
                ProvisioningOperation,
                { tenantId: tenant, id: operation.id },
                { status: 'succeeded', finishedAt: new Date(), error: null },
              ),
            );
          }
        } catch (error) {
          const message =
            error instanceof BadRequestException || error instanceof ConflictException
              ? error.message
              : 'Provisioning failed; check connector credentials, permissions, policy and account data';
          await this.run(tenant, 'system:provisioning', (m) =>
            m.query(
              `UPDATE provisioning_operations SET status='failed',fulfillment=CASE WHEN request_item_id IS NULL AND certification_item_id IS NULL THEN fulfillment ELSE 'failed' END,error=$3,finished_at=now(),next_attempt_at=now()+LEAST(power(2,attempts),3600)*interval '1 second' WHERE tenant_id=$1 AND id=$2`,
              [tenant, operation.id, message],
            ),
          );
        }
      }
    } finally {
      if (locked)
        await lock
          .query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [`provisioning:${tenant}`])
          .catch(() => undefined);
      await lock.release();
      this.running.delete(tenant);
    }
  }

  private async recordConnectorAction(
    tenant: string,
    operation: ProvisioningOperation,
    action: string,
    authorizationId?: string,
    accountId?: string,
  ) {
    // Commit intent before the external call, including when subsequent work rolls back.
    await this.run(tenant, 'system:provisioning', (m) =>
      m.query(
        `UPDATE provisioning_operations SET payload=payload || $3::jsonb WHERE tenant_id=$1 AND id=$2`,
        [
          tenant,
          operation.id,
          JSON.stringify({
            lastConnectorAction: {
              action,
              authorizationId,
              accountId,
              attempt: operation.attempts,
              recordedAt: new Date().toISOString(),
              outcome: 'attempted',
            },
          }),
        ],
      ),
    );
  }

  private async execute(
    tenant: string,
    app: Application,
    identity: Identity,
    account: Account | null,
    operation: ProvisioningOperation,
    secret?: string,
  ) {
    if (
      operation.origin.type === 'lifecycle' &&
      operation.payload.identityStatus !== identity.status
    )
      return;
    if (
      operation.origin.type === 'lifecycle' &&
      typeof operation.payload.accountType === 'string' &&
      !objectTypes(app.connectorConfig).accounts.some(
        (type) => type.key === operation.payload.accountType,
      )
    )
      throw new ConflictException('Lifecycle account type is no longer configured');
    const resolver = compilePolicies(app.provisioningPolicy);
    const accountType =
      typeof operation.payload.accountType === 'string'
        ? operation.payload.accountType
        : (account?.accountType ?? resolver.config.defaultAccountType);
    let selectedPolicy = resolver.account(accountType);
    if (operation.origin.type === 'lifecycle') {
      const platform = app.connectorType === 'platform';
      const lifecycle = resolver.lifecycle(identity.kind, accountType, {
        fromStatus:
          typeof operation.payload.previousIdentityStatus === 'string'
            ? operation.payload.previousIdentityStatus
            : undefined,
        toStatus:
          typeof operation.payload.identityStatus === 'string'
            ? operation.payload.identityStatus
            : undefined,
        action: operation.action,
      });
      if (platform) {
        if (operation.action !== (identity.status === 'active' ? 'enable' : 'disable'))
          throw new ConflictException(
            'Platform lifecycle action no longer matches identity status',
          );
      } else if (!lifecycle?.enabled)
        throw new BadRequestException('Lifecycle policy is disabled or no longer matches');
      selectedPolicy = { ...selectedPolicy, accountType, enabled: true };
    }
    if (!selectedPolicy && operation.origin.type === 'attribute_sync')
      selectedPolicy = resolver.update(identity.kind, accountType);
    if (!selectedPolicy)
      throw new BadRequestException('No provisioning policy is configured for this account type');
    const policy = { ...selectedPolicy };
    const effectiveUpdate = resolver.update(identity.kind, policy.accountType);
    if (operation.origin.type === 'attribute_sync' && effectiveUpdate)
      policy.enabled = effectiveUpdate.enabled;
    if (
      !['disable', 'delete'].includes(operation.action) &&
      !accountAcceptsIdentity(app.connectorConfig, policy.accountType, identity.kind)
    )
      throw new BadRequestException('This account type cannot represent the identity type');
    if (
      operation.origin.type === 'lifecycle' &&
      typeof operation.payload.accountType === 'string'
    ) {
      if (
        !objectTypes(app.connectorConfig).accounts.some(
          (type) => type.key === operation.payload.accountType,
        )
      )
        throw new ConflictException('Lifecycle account type is no longer configured');
      policy.accountType = operation.payload.accountType;
    }
    if (
      app.connectorType === 'platform' &&
      !account &&
      !(
        await this.run(tenant, 'system:provisioning', (m) =>
          desiredAuthorizations(m, tenant, identity.id, app.id, policy.accountType),
        )
      ).length
    )
      return;
    if (policy.enabled !== true) throw new BadRequestException('Provisioning is disabled');
    if (operation.payload?.accountType && operation.payload.accountType !== policy.accountType)
      throw new ConflictException(
        'Provisioning account type changed; review the previous operation before retrying',
      );
    const savedExternalId =
      typeof operation.payload?.externalId === 'string' ? operation.payload.externalId : null;
    const exists = !!(account || savedExternalId);
    // Reconciliation is access-driven. Lifecycle actions are queued explicitly on status changes.
    const chosen = operation.action === 'reconcile' ? 'update' : (operation.action as Action);
    let action: Action = chosen;
    if (!exists) {
      if (
        operation.origin.type === 'attribute_sync' ||
        ['enable', 'disable', 'delete'].includes(chosen)
      )
        return;
      const desired = await this.run(tenant, 'system:provisioning', (m) =>
        desiredAuthorizations(m, tenant, identity.id, app.id, policy.accountType),
      );
      if (identity.status !== 'active' || !desired.length) return;
      action = 'create';
    } else if (chosen === 'create') action = 'update';
    const actionPolicy = action === 'update' ? (effectiveUpdate ?? policy) : policy;
    const rules = actionPolicy.mappings?.[action] ?? [];
    const coreFields = {
      id: identity.id,
      displayName: identity.displayName,
      email: identity.email,
      kind: identity.kind,
      status: identity.status,
    };
    const mapped = rules.length
      ? (
          await this.transforms.evaluate(
            tenant,
            'system:provisioning',
            { identity: { ...coreFields, attributes: identity.attributes } },
            rules,
            { ...coreFields, ...identity.attributes },
          )
        ).mapped
      : {};
    const required = actionPolicy.requiredAttributes?.[action] ?? [];
    for (const key of required)
      if (mapped[key] === undefined || mapped[key] === null || mapped[key] === '')
        throw new BadRequestException(`Provisioning policy requires attribute ${key}`);
    const storedAttributes = Object.fromEntries(
      Object.entries(mapped).filter(([key]) => !/(password|secret|token|credential)/i.test(key)),
    );
    const username = String(
      mapped.userName ??
        mapped.userPrincipalName ??
        mapped.mail ??
        mapped.username ??
        identity.email ??
        identity.displayName,
    ).trim();
    if (!username || username.length > 256)
      throw new BadRequestException('Provisioning policy did not produce a valid username');
    let externalId = account?.externalId ?? savedExternalId;
    const connector = app.connectorType
      ? createConnector(app.connectorType, app.connectorConfig, {
          tenant,
          actor: 'system:provisioning',
          database: (work) => this.run(tenant, 'system:provisioning', work),
          secret: secret
            ? await this.run(tenant, 'system:provisioning', () =>
                resolveApplicationCredential(secret!, `application:${tenant}:${app.id}`),
              )
            : '',
        })
      : null;
    if (connector?.provisioningMode === 'remote') {
      if (!connector.supports(action, policy.accountType))
        throw new BadRequestException(`Connector does not support ${action}`);
      if (action === 'create' && policy.accountType === 'user' && connector.canFindAccount) {
        const key = connector.creationLookupAttribute;
        const creationUsername = connector.creationLookupValue(mapped);
        if (typeof creationUsername !== 'string' || !creationUsername.trim())
          throw new BadRequestException(
            `Account creation requires ${key ?? 'a lookup attribute'} for safe retries`,
          );
        const previous = operation.payload.creationUsername;
        if (previous && previous !== creationUsername)
          throw new ConflictException(
            'Creation username changed after an attempt; resolve the account before retrying',
          );
        const found = await connector.findAccount(creationUsername);
        if (found)
          throw new ConflictException(
            previous
              ? 'An account exists after an uncertain creation attempt; import and correlate it before retrying'
              : 'An account with this username already exists; import and correlate it first',
          );
        if (!previous) {
          operation.payload = { ...operation.payload, creationUsername: creationUsername };
          await this.run(tenant, 'system:provisioning', (m) =>
            m.query(
              'UPDATE provisioning_operations SET payload=payload || $3::jsonb WHERE tenant_id=$1 AND id=$2',
              [tenant, operation.id, JSON.stringify(operation.payload)],
            ),
          );
        }
      }
      if (
        action === 'create' &&
        app.connectorType !== 'platform' &&
        operation.payload.remoteCreateAttempted
      )
        throw new ConflictException(
          'Creation outcome is uncertain; aggregate and correlate the account before retrying',
        );
      const beforeSend =
        action === 'create'
          ? async () => {
              // Mark only after configuration and request handlers pass, immediately before the POST.
              operation.payload = {
                ...operation.payload,
                accountType: policy.accountType,
                remoteCreateAttempted: true,
              };
              await this.run(tenant, 'system:provisioning', (m) =>
                m.query(
                  'UPDATE provisioning_operations SET payload=payload || $3::jsonb WHERE tenant_id=$1 AND id=$2',
                  [tenant, operation.id, JSON.stringify(operation.payload)],
                ),
              );
            }
          : undefined;
      await this.run(tenant, 'system:provisioning', (m) =>
        m.query(
          `UPDATE provisioning_operations SET payload=payload || $3::jsonb WHERE tenant_id=$1 AND id=$2`,
          [
            tenant,
            operation.id,
            JSON.stringify({
              resolvedAction: action,
              identityVersion: identity.version,
              policyVersion: app.version,
            }),
          ],
        ),
      );
      await this.recordConnectorAction(tenant, operation, action, undefined, account?.id);
      const result = await connector.provision({
        action,
        accountType: policy.accountType,
        externalId,
        attributes:
          app.connectorType === 'platform'
            ? { ...mapped, platformIdentityId: identity.id, platformEmail: identity.email }
            : mapped,
        operationId: operation.id,
        beforeSend,
      });
      if (action === 'create') {
        externalId = result!.id as string;
        operation.payload = { ...operation.payload, externalId };
        await this.run(tenant, 'system:provisioning', (m) =>
          m.query(
            'UPDATE provisioning_operations SET payload=payload || $3::jsonb WHERE tenant_id=$1 AND id=$2',
            [tenant, operation.id, JSON.stringify(operation.payload)],
          ),
        );
      }
    } else
      throw new BadRequestException(
        'Configure a write-back connection before provisioning accounts',
      );
    await this.run(tenant, 'system:provisioning', async (m) => {
      let current = await m.findOneBy(Account, {
        tenantId: tenant,
        applicationId: app.id,
        identityId: identity.id,
        ...(account ? { id: account.id } : {}),
        accountType: policy.accountType,
      });
      if (action === 'delete') {
        if (current) {
          await m.delete(AccountAuthorization, { tenantId: tenant, accountId: current.id });
          await m.delete(Account, { tenantId: tenant, id: current.id });
        }
        return;
      }
      if (!current)
        current = m.create(Account, {
          tenantId: tenant,
          applicationId: app.id,
          identityId: identity.id,
          accountType: policy.accountType,
          kind:
            objectTypes(app.connectorConfig).accounts.find((t) => t.key === policy.accountType)
              ?.accountKind ?? 'personal',
          externalId: externalId!,
          username,
          status: action === 'disable' ? 'disabled' : 'active',
          attributes: storedAttributes,
        });
      else {
        current.externalId = externalId ?? current.externalId;
        current.username = username;
        current.attributes = { ...current.attributes, ...storedAttributes };
        if (action === 'enable' || action === 'create') current.status = 'active';
        if (action === 'disable') current.status = 'disabled';
      }
      // Observation timestamps are owned by aggregation, not connector writes.
      current = await m.save(Account, current);
      if (
        action !== 'disable' &&
        operation.origin.type !== 'attribute_sync' &&
        operation.origin.type !== 'lifecycle'
      )
        await this.syncEntitlements(m, tenant, identity, app, current, operation);
      if (app.connectorType === 'platform') {
        // Read the local target, never copy intended assignments into observed inventory.
        const [target] = await m.query(
          'SELECT enabled FROM users WHERE tenant_id=$1 AND id::text=$2 AND identity_id=$3',
          [tenant, current.externalId, identity.id],
        );
        if (!target) throw new ConflictException('Platform account identity link changed');
        await m.query(
          'UPDATE accounts SET status=$3,last_observed_at=now() WHERE tenant_id=$1 AND id=$2',
          [tenant, current.id, target.enabled ? 'active' : 'disabled'],
        );
        await m.query('DELETE FROM account_authorizations WHERE tenant_id=$1 AND account_id=$2', [
          tenant,
          current.id,
        ]);
        await m.query(
          `INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source)
          SELECT $1,$2,$3,p.authorization_id,'platform' FROM platform_entitlement_memberships($1) p
          JOIN authorizations a ON a.tenant_id=p.tenant_id AND a.id=p.authorization_id AND a.application_id=$2
          WHERE p.tenant_id=$1 AND p.user_id::text=$4`,
          [tenant, app.id, current.id, current.externalId],
        );
        if (!operation.requestItemId && !operation.certificationItemId)
          await m.query(
            "UPDATE provisioning_operations SET fulfillment='verified',verified_at=now() WHERE tenant_id=$1 AND id=$2",
            [tenant, operation.id],
          );
      }
    });
  }

  private async syncEntitlements(
    m: EntityManager,
    tenant: string,
    identity: Identity,
    app: Application,
    account: Account,
    operation: ProvisioningOperation,
  ) {
    const ids = await desiredAuthorizations(
      m,
      tenant,
      identity.id,
      app.id,
      account.accountType ?? 'user',
    );
    const rows = ids.length
      ? (
          await m.findBy(Authorization, { tenantId: tenant, applicationId: app.id, id: In(ids) })
        ).map((auth) => ({ id: auth.id, external_id: auth.externalId, kind: auth.kind }))
      : [];
    for (const row of rows)
      if (
        !accountAcceptsIdentity(
          app.connectorConfig,
          account.accountType ?? 'user',
          identity.kind,
        ) ||
        !entitlementAcceptsAccount(app.connectorConfig, row.kind, account.accountType ?? 'user')
      )
        throw new BadRequestException(
          'Intended access is incompatible with the receiving account type',
        );
    const desired = new Set(rows.map((row: any) => row.id));
    const existing: { authorizationId: string }[] = await m.query(
      'SELECT authorization_id AS \"authorizationId\" FROM provisioning_memberships WHERE tenant_id=$1 AND account_id=$2',
      [tenant, account.id],
    );
    const existingIds = new Set(existing.map((edge) => edge.authorizationId));
    if (app.connectorType === 'platform') {
      // A successful write journal is not target-state evidence: repair out-of-band removals.
      const actual: { authorizationId: string }[] = await m.query(
        `SELECT authorization_id AS "authorizationId" FROM platform_entitlement_memberships($1) WHERE tenant_id=$1 AND user_id::text=$2`,
        [tenant, account.externalId],
      );
      existingIds.clear();
      for (const edge of actual) existingIds.add(edge.authorizationId);
    }
    for (const row of rows)
      if (!existingIds.has(row.id)) {
        if (
          app.connectorType &&
          createConnector(app.connectorType, app.connectorConfig, {
            tenant,
            actor: 'system:provisioning',
            secret: '',
          }).provisioningMode === 'remote'
        ) {
          const [credential] = await m.query(
            'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
            [tenant, app.id],
          );
          await this.recordConnectorAction(tenant, operation, 'assign', row.id, account.id);
          await provisionRemote(
            app.connectorType,
            app.connectorConfig,
            credential?.ciphertext
              ? await resolveApplicationCredential(
                  credential.ciphertext,
                  `application:${tenant}:${app.id}`,
                )
              : '',
            tenant,
            'assign',
            account.externalId,
            {},
            row.external_id,
            operation.id,
            undefined,
            { accountType: account.accountType, entitlementType: row.kind },
            (work) => work(m),
          );
        }
        await m.query(
          'INSERT INTO provisioning_memberships(tenant_id,application_id,account_id,authorization_id) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,account_id,authorization_id) DO NOTHING',
          [tenant, app.id, account.id, row.id],
        );
      }
    for (const edge of existing)
      if (!desired.has(edge.authorizationId)) {
        const auth = await m.findOneBy(Authorization, {
          tenantId: tenant,
          id: edge.authorizationId,
        });
        if (
          auth &&
          app.connectorType &&
          createConnector(app.connectorType, app.connectorConfig, {
            tenant,
            actor: 'system:provisioning',
            secret: '',
          }).provisioningMode === 'remote'
        ) {
          const [credential] = await m.query(
            'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
            [tenant, app.id],
          );
          await this.recordConnectorAction(
            tenant,
            operation,
            'unassign',
            edge.authorizationId,
            account.id,
          );
          await provisionRemote(
            app.connectorType,
            app.connectorConfig,
            credential?.ciphertext
              ? await resolveApplicationCredential(
                  credential.ciphertext,
                  `application:${tenant}:${app.id}`,
                )
              : '',
            tenant,
            'unassign',
            account.externalId,
            {},
            auth.externalId,
            operation.id,
            undefined,
            { accountType: account.accountType, entitlementType: auth.kind },
            (work) => work(m),
          );
        }
        await m.query(
          'DELETE FROM provisioning_memberships WHERE tenant_id=$1 AND account_id=$2 AND authorization_id=$3',
          [tenant, account.id, edge.authorizationId],
        );
      }
  }
}
