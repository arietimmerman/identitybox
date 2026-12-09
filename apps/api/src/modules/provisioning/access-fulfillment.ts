import { accessCalculationCtes } from './access-calculation';
import {
  accountAcceptsIdentity,
  entitlementAcceptsAccount,
} from '../../contracts/application-object-types';
import {
  defaultAccountType,
  resolveProvisioningPolicy,
} from '../../contracts/provisioning-policies';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { resolveApplicationCredential } from '../../platform/security/credential-provider';
import { AccessRequestItem } from '../access-requests/access-request.entities';
import { Account, AccountAuthorization } from '../applications/account.entities';
import { Application } from '../applications/application.entity';
import { createConnector } from '../applications/connectors/connectors.registry';
import { provisionRemote } from '../applications/connectors/remote';
import { Authorization } from '../applications/entitlement.entities';
import { Identity } from '../identities/identity.entity';
import { ProvisioningOperation } from './provisioning-operation.entity';

export async function desiredAuthorizationTargets(
  m: EntityManager,
  tenant: string,
  identityId: string,
  appId: string,
  accountType?: string,
): Promise<{ id: string; accountType: string }[]> {
  return m.query(
    `WITH RECURSIVE ${accessCalculationCtes}
    SELECT DISTINCT authorization_id AS id,account_type AS "accountType"
    FROM contributing_grants WHERE application_id=$3
      AND ($4::text IS NULL OR account_type=$4)`,
    [tenant, identityId, appId, accountType ?? null],
  );
}
export async function desiredAuthorizations(
  m: EntityManager,
  tenant: string,
  identityId: string,
  appId: string,
  accountType?: string,
): Promise<string[]> {
  return [
    ...new Set(
      (await desiredAuthorizationTargets(m, tenant, identityId, appId, accountType)).map(
        (row) => row.id,
      ),
    ),
  ];
}

export async function queueRequestFulfillment(
  m: EntityManager,
  tenant: string,
  item: AccessRequestItem,
) {
  const authorizations: { id: string; application_id: string; account_type?: string }[] =
    item.targetType === 'authorization'
      ? await m.query(
          `SELECT a.id,a.application_id,COALESCE(a.provisioning_account_type,p.provisioning_policy->>'defaultAccountType') AS account_type FROM authorizations a JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id WHERE a.tenant_id=$1 AND a.id=$2`,
          [tenant, item.targetId],
        )
      : await m.query(
          `WITH RECURSIVE role_set(id) AS (SELECT $2::uuid UNION SELECT r.included_role_id FROM role_inclusions r JOIN role_set s ON s.id=r.role_id WHERE r.tenant_id=$1)
        SELECT DISTINCT a.id,a.application_id,COALESCE(ra.account_type,a.provisioning_account_type,p.provisioning_policy->>'defaultAccountType') AS account_type FROM authorizations a JOIN applications p ON p.tenant_id=a.tenant_id AND p.id=a.application_id JOIN role_authorizations ra ON ra.tenant_id=a.tenant_id AND ra.authorization_id=a.id JOIN role_set s ON s.id=ra.role_id WHERE a.tenant_id=$1`,
          [tenant, item.targetId],
        );
  await queueAccessFulfillment(m, tenant, item.identityId, authorizations, {
    requestItemId: item.id,
    action: item.action ?? 'grant',
  });
  if (!authorizations.length)
    item.fulfillmentNote = `${item.fulfillmentNote ?? 'Assignment recorded.'} No application entitlements require fulfillment.`;
}

/** Shared evidence-tracked fulfillment for approved requests and certification decisions. */
export async function queueAccessFulfillment(
  m: EntityManager,
  tenant: string,
  identityId: string,
  authorizations: { id: string; application_id: string; account_type?: string }[],
  origin: { requestItemId?: string; certificationItemId?: string; action: 'grant' | 'remove' },
) {
  for (const appId of new Set(authorizations.map((a) => a.application_id))) {
    const app = await m.findOneByOrFail(Application, { tenantId: tenant, id: appId });
    const targets = new Map<string, Set<string>>();
    const add = (type: string, id: string) => {
      const ids = targets.get(type) ?? new Set<string>();
      ids.add(id);
      targets.set(type, ids);
    };
    const supplied = authorizations.filter((a) => a.application_id === appId);
    const entitlements = await m.findBy(Authorization, {
      tenantId: tenant,
      applicationId: appId,
      id: In(supplied.map((a) => a.id)),
    });
    for (const auth of supplied)
      add(
        auth.account_type ??
          entitlements.find((item) => item.id === auth.id)?.provisioningAccountType ??
          defaultAccountType(app.provisioningPolicy),
        auth.id,
      );
    if (origin.action === 'remove') {
      const existing = await m.query(
        `SELECT DISTINCT c.account_type,e.authorization_id FROM accounts c JOIN (
        SELECT account_id,authorization_id,tenant_id FROM provisioning_memberships
        UNION SELECT account_id,authorization_id,tenant_id FROM account_authorizations
      ) e ON e.tenant_id=c.tenant_id AND e.account_id=c.id
      WHERE c.tenant_id=$1 AND c.application_id=$2 AND c.identity_id=$3 AND e.authorization_id=ANY($4::uuid[])`,
        [tenant, appId, identityId, supplied.map((a) => a.id)],
      );
      for (const edge of existing) add(edge.account_type, edge.authorization_id);
    }
    for (const [accountType, ids] of targets)
      await m.save(
        ProvisioningOperation,
        m.create(ProvisioningOperation, {
          tenantId: tenant,
          applicationId: appId,
          identityId,
          origin: {
            type: origin.requestItemId ? 'access_request' : 'certification_decision',
            sourceId: origin.requestItemId ?? origin.certificationItemId!,
            reason: `${origin.requestItemId ? 'Approved access request' : 'Certification decision'}: ${origin.action}`,
          },
          requestItemId: origin.requestItemId ?? null,
          certificationItemId: origin.certificationItemId ?? null,
          action: 'reconcile',
          fulfillment: 'pending',
          ownerIdentityId: app.ownerIdentityId,
          ownerWorkgroupId: app.ownerWorkgroupId,
          payload: {
            accountType,
            accessRequest: !!origin.requestItemId,
            requestAction: origin.action,
            authorizationIds: [...ids],
          },
        }),
      );
  }
}

/** Revoke exact reviewed assignments; independently granted access is retained. */
export async function revokeAssignments(
  m: EntityManager,
  tenant: string,
  item: {
    targetType: 'role' | 'authorization';
    targetId: string;
    identityId: string;
    assignmentIds: string[];
  },
  reason: string,
) {
  const table = item.targetType === 'role' ? 'role_assignments' : 'authorization_assignments';
  const field = item.targetType === 'role' ? 'role_id' : 'authorization_id';
  const changed = await m.query(
    `UPDATE ${table} SET status='revoked',reason=$5
    WHERE tenant_id=$1 AND identity_id=$2 AND ${field}=$3 AND id=ANY($4::uuid[])
      AND status='active' AND source<>'assignment-rule' AND (valid_until IS NULL OR valid_until>now()) RETURNING id`,
    [tenant, item.identityId, item.targetId, item.assignmentIds, reason],
  );
  return (Array.isArray(changed[0]) ? changed[0] : changed).length as number;
}

export type Expected = { id: string; present: boolean };

export async function executeRequestFulfillment(
  m: EntityManager,
  tenant: string,
  operation: ProvisioningOperation,
  provisionAccount: (account?: Account) => Promise<void>,
  recordAction: (
    action: string,
    authorizationId: string,
    accountId: string,
  ) => Promise<void> = async () => {},
) {
  const app = await m.findOneByOrFail(Application, {
    tenantId: tenant,
    id: operation.applicationId,
  });
  const identity = await m.findOneByOrFail(Identity, {
    tenantId: tenant,
    id: operation.identityId!,
  });
  if (operation.payload.requestAction === 'grant' && identity.status !== 'active')
    throw new ConflictException('The identity is no longer active; access cannot be granted');
  const targetAccountType =
    typeof operation.payload.accountType === 'string'
      ? operation.payload.accountType
      : defaultAccountType(app.provisioningPolicy);
  const policy = resolveProvisioningPolicy(
    app.provisioningPolicy,
    identity.kind,
    targetAccountType,
  );
  let accounts = await m.findBy(Account, {
    tenantId: tenant,
    applicationId: app.id,
    identityId: identity.id,
  });
  accounts = accounts.filter((a) => (a.accountType ?? 'user') === targetAccountType);
  let account = operation.accountId
    ? accounts.find((a) => a.id === operation.accountId)
    : accounts.length === 1
      ? accounts[0]
      : undefined;
  if (operation.accountId && !account)
    throw new ConflictException('Selected account is no longer linked to this identity');
  if (!operation.accountId && accounts.length > 1) {
    operation.fulfillment = 'needs_account';
    operation.status = 'succeeded';
    operation.error = 'Select the account to change.';
    await m.save(operation);
    return;
  }
  const desired = new Set(
    await desiredAuthorizations(m, tenant, identity.id, app.id, targetAccountType),
  );
  const ids = operation.payload.authorizationIds as string[];
  const expectations: Expected[] = ids.map((id) => ({ id, present: desired.has(id) }));
  operation.payload = { ...operation.payload, expectations };
  const connector = app.connectorType
    ? createConnector(app.connectorType, app.connectorConfig, {
        tenant,
        actor: 'system:provisioning',
        secret: '',
        database: (work) => work(m),
      })
    : null;
  const typedAuthorizations = await m.findBy(Authorization, {
    tenantId: tenant,
    applicationId: app.id,
    id: In(ids),
  });
  for (const entry of expectations.filter((entry) => entry.present)) {
    const entitlement = typedAuthorizations.find((a) => a.id === entry.id);
    if (
      !entitlement ||
      !accountAcceptsIdentity(app.connectorConfig, targetAccountType, identity.kind) ||
      !entitlementAcceptsAccount(app.connectorConfig, entitlement.kind, targetAccountType)
    )
      throw new BadRequestException(
        'The requested access is incompatible with this identity and account type',
      );
  }
  const automatic =
    app.status === 'active' &&
    connector?.provisioningMode === 'remote' &&
    expectations.every((entry) =>
      connector.supports(
        entry.present ? 'assign' : 'unassign',
        targetAccountType,
        typedAuthorizations.find((a) => a.id === entry.id)?.kind,
      ),
    ) &&
    policy?.enabled === true;
  const existingAccount = account;
  if (
    !account &&
    automatic &&
    operation.payload.requestAction === 'grant' &&
    expectations.some((entry) => entry.present)
  ) {
    // Account creation persists its external ID before subsequent membership work.
    await provisionAccount();
    accounts = await m.findBy(Account, {
      tenantId: tenant,
      applicationId: app.id,
      identityId: identity.id,
    });
    accounts = accounts.filter((a) => (a.accountType ?? 'user') === targetAccountType);
    if (accounts.length !== 1)
      throw new ConflictException('Account creation did not resolve a single account');
    account = accounts[0];
  }
  if (existingAccount && automatic) await provisionAccount(account);
  operation.accountId = account?.id ?? null;
  if (!automatic || !account) {
    operation.fulfillment = 'manual';
    operation.status = 'succeeded';
    operation.error = !account
      ? 'Create or correlate the account, then select it before verifying fulfillment.'
      : null;
    await m.save(operation);
    return;
  }
  const [credential] = await m.query(
    'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
    [tenant, app.id],
  );
  const secret = credential
    ? await resolveApplicationCredential(credential.ciphertext, `application:${tenant}:${app.id}`)
    : '';
  const authorizations = await m.findBy(Authorization, {
    tenantId: tenant,
    applicationId: app.id,
    id: In(ids),
  });
  if (authorizations.length !== ids.length)
    throw new ConflictException('An entitlement is no longer available');
  for (const expected of expectations) {
    const authorization = authorizations.find((a) => a.id === expected.id)!;
    await recordAction(expected.present ? 'assign' : 'unassign', expected.id, account.id);
    await provisionRemote(
      app.connectorType!,
      app.connectorConfig,
      secret,
      tenant,
      expected.present ? 'assign' : 'unassign',
      account.externalId,
      {},
      authorization.externalId,
      operation.id,
      undefined,
      { accountType: account.accountType, entitlementType: authorization.kind },
      (work) => work(m),
    );
    if (expected.present)
      await m.query(
        `INSERT INTO provisioning_memberships(tenant_id,application_id,account_id,authorization_id) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,account_id,authorization_id) DO NOTHING`,
        [tenant, app.id, account.id, expected.id],
      );
    else
      await m.query(
        'DELETE FROM provisioning_memberships WHERE tenant_id=$1 AND account_id=$2 AND authorization_id=$3',
        [tenant, account.id, expected.id],
      );
  }
  operation.fulfillment = 'awaiting_verification';
  operation.status = 'succeeded';
  operation.error = null;
  operation.finishedAt = new Date();
  operation.nextAttemptAt = new Date(Date.now() + 5000);
  await m.save(operation);
}

export async function verifyRequestFulfillment(
  m: EntityManager,
  tenant: string,
  operation: ProvisioningOperation,
) {
  const expected = operation.payload.expectations as Expected[] | undefined;
  if (!expected || !operation.accountId) return;
  const app = await m.findOneByOrFail(Application, {
    tenantId: tenant,
    id: operation.applicationId,
  });
  const account = await m.findOneBy(Account, {
    tenantId: tenant,
    id: operation.accountId,
    applicationId: app.id,
    identityId: operation.identityId!,
  });
  if (!account) throw new ConflictException('Selected account is no longer available');
  if (
    typeof operation.payload.accountType === 'string' &&
    operation.payload.accountType !== (account.accountType ?? 'user')
  )
    throw new ConflictException('Selected account does not match the provisioning account type');
  const current = new Set(
    await desiredAuthorizations(
      m,
      tenant,
      operation.identityId!,
      app.id,
      account.accountType ?? 'user',
    ),
  );
  if (expected.some((e) => e.present !== current.has(e.id))) {
    operation.status = 'queued';
    operation.fulfillment = 'pending';
    operation.attempts = 0;
    operation.error = 'Access requirements changed; reconciling the current grants.';
    operation.nextAttemptAt = new Date();
    await m.save(operation);
    return;
  }
  const authorizations = await m.findBy(Authorization, {
    tenantId: tenant,
    applicationId: app.id,
    id: In(expected.map((e) => e.id)),
  });
  if (authorizations.length !== expected.length)
    throw new ConflictException('An entitlement is no longer available');
  let complete = true;
  const connector = app.connectorType
    ? createConnector(app.connectorType, app.connectorConfig, {
        tenant,
        actor: 'system:provisioning',
        secret: '',
        database: (work) => work(m),
      })
    : null;
  if (
    connector?.canReadMembership &&
    (account.accountType ?? 'user') === 'user' &&
    authorizations.every((a) => a.kind === 'group')
  ) {
    const [credential] = await m.query(
      'SELECT ciphertext FROM application_secrets WHERE tenant_id=$1 AND application_id=$2',
      [tenant, app.id],
    );
    if (!credential && connector.requiresCredential)
      throw new BadRequestException('Configure the connector credential');
    const verifier = createConnector(app.connectorType!, app.connectorConfig, {
      tenant,
      actor: 'system:provisioning',
      secret: credential
        ? await resolveApplicationCredential(
            credential.ciphertext,
            `application:${tenant}:${app.id}`,
          )
        : '',
      database: (work) => work(m),
    });
    for (const entry of expected) {
      const auth = authorizations.find((a) => a.id === entry.id)!;
      const present = await verifier.readMembership(account.externalId, auth.externalId);
      if (present)
        await m.query(
          `INSERT INTO account_authorizations(tenant_id,application_id,account_id,authorization_id,source,observed_at) VALUES($1,$2,$3,$4,$5,now())
        ON CONFLICT(tenant_id,account_id,authorization_id) DO UPDATE SET source=EXCLUDED.source,observed_at=now()`,
          [tenant, app.id, account.id, entry.id, app.connectorType],
        );
      else
        await m.delete(AccountAuthorization, {
          tenantId: tenant,
          accountId: account.id,
          authorizationId: entry.id,
        });
      if (present !== entry.present) complete = false;
    }
  } else {
    // Only a successful full aggregation after execution/attestation is evidence of absence.
    const [fresh] = await m.query(
      `SELECT 1 FROM aggregation_runs r JOIN accounts a ON a.tenant_id=r.tenant_id AND a.application_id=r.application_id AND a.id=$4 AND account_last_observed(a.tenant_id,a.id,a.last_observed_at)>=r.created_at WHERE r.tenant_id=$1 AND r.application_id=$2 AND r.status='succeeded' AND r.created_at>$3 LIMIT 1`,
      [
        tenant,
        app.id,
        operation.attestedAt ?? operation.finishedAt ?? operation.createdAt,
        account.id,
      ],
    );
    if (!fresh) complete = false;
    for (const entry of expected) {
      const present = await m.existsBy(AccountAuthorization, {
        tenantId: tenant,
        accountId: account.id,
        authorizationId: entry.id,
      });
      if (present !== entry.present) complete = false;
    }
  }
  operation.fulfillment = complete ? 'verified' : 'awaiting_verification';
  operation.verifiedAt = complete ? new Date() : null;
  operation.error = complete
    ? null
    : 'Waiting for source evidence matching the current access requirements.';
  operation.nextAttemptAt = new Date(Date.now() + 60000);
  await m.save(operation);
}
