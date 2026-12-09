import { BadRequestException } from '@nestjs/common';
import { identityboxWorkloadAlias, workloadAudience, workloadSubject } from './federation-contract';
import { workloadDiscovery } from '../../../../../platform/security/workload-issuer';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identical values to assertion signing, derived from the authenticated tenant, never a caller's tenant. */
export function entraFederationSetup(tenant: string, directoryId?: string, clientId?: string) {
  if (
    (directoryId !== undefined || clientId !== undefined) &&
    (!uuid.test(directoryId ?? '') || !uuid.test(clientId ?? ''))
  )
    throw new BadRequestException(
      'Provide both directoryId and clientId as UUIDs to obtain the exact federation subject',
    );
  let issuer: string | undefined;
  try {
    issuer = workloadDiscovery().issuer;
  } catch {
    /* The setup response reports deployment readiness separately. */
  }
  const subject =
    directoryId && clientId ? workloadSubject(tenant, directoryId, clientId) : undefined;
  const federatedCredential =
    issuer && subject
      ? {
          name: `identitybox-${tenant.toLowerCase()}`,
          issuer,
          subject,
          audiences: [workloadAudience],
          description: 'Identitybox connector workload identity',
        }
      : undefined;
  return {
    available: !!issuer,
    ...(!issuer
      ? {
          configurationIssue:
            'The deployment workload signing key or public HTTPS APP_ORIGIN is missing or invalid. Deploy the issuer before testing federation.',
        }
      : {}),
    tenant,
    issuer,
    audience: workloadAudience,
    subject,
    subjectTemplate: `identitybox:tenant:${tenant.toLowerCase()}:entra:{directoryId}:{clientId}`,
    directoryId,
    clientId,
    authentication: { workloadIdentity: identityboxWorkloadAlias, clientSecretRequired: false },
    ...(issuer
      ? { discoveryUrl: `${issuer}/.well-known/openid-configuration`, jwksUrl: `${issuer}/jwks` }
      : {}),
    ...(federatedCredential
      ? {
          federatedCredential,
          portalFields: [
            { label: 'Federated credential scenario', value: 'Other issuer' },
            { label: 'Issuer', value: federatedCredential.issuer },
            { label: 'Type', value: 'Explicit subject identifier' },
            { label: 'Value', value: federatedCredential.subject },
            { label: 'Name', value: federatedCredential.name },
            { label: 'Description', value: federatedCredential.description },
            { label: 'Audience', value: workloadAudience },
          ],
          graphRequest: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            url: `https://graph.microsoft.com/v1.0/applications(appId='${clientId!.toLowerCase()}')/federatedIdentityCredentials`,
            body: federatedCredential,
          },
        }
      : {}),
    setup: {
      status: !issuer
        ? 'deployment_unavailable'
        : subject
          ? 'entra_configuration_not_verified'
          : 'directory_and_client_ids_required',
      metadataOperation: {
        method: 'GET',
        path: '/api/v1/connectors/entra/federation',
        query: { directoryId: 'Entra directory UUID', clientId: 'Entra application client UUID' },
      },
      steps: [
        'Obtain the exact subject with both directoryId and clientId, or read applications/:id/federation for an existing connector. Do not guess the subject from issuer/audience alone.',
        'In the specified Entra directory, open App registrations and select the application by its client ID. Under Certificates & secrets > Federated credentials, add an Other issuer credential using portalFields exactly. Choose Explicit subject identifier for Type; enter the subject in Value. Name and Description are supplied too. Alternatively, submit graphRequest with a separately authorized Entra administrator session.',
        'The Graph request addresses the app by its client ID (appId); do not substitute the Identitybox application ID or confuse it with the Entra application object ID. Read existing federated credentials before creating one to avoid duplicates.',
        'Grant Microsoft Graph application permissions and administrator consent. User.Read.All supports account sampling; Group.Read.All supports basic group inventory/memberships. Additional collections and provisioning actions require their own permissions; do not request write permissions merely to test a read connection.',
        'Allow Entra trust/consent changes to propagate, then save the Identitybox connector with workloadIdentity=identitybox and no clientSecret or credentialReference.',
        'Run test-connection, then preview-accounts. These only sample accounts; they do not import inventory or verify every entitlement/provisioning permission. Queue aggregation only after authentication is verified and an import is authorized.',
      ],
      trustManagementAuthorization: {
        delegated: {
          graphScopes: ['Application.ReadWrite.All'],
          actor: 'Application owner or supported Entra application administrator role',
        },
        application: {
          graphPermissions: ['Application.ReadWrite.OwnedBy'],
          applicationOwnershipRequired: true,
        },
        note: 'These permissions belong to the separately authorized trust-setup client. Do not grant application-management permissions to the Identitybox connector merely to read accounts or groups.',
      },
      externalAuthorizationRequired: true,
      note: 'Identitybox cannot use an untrusted workload token to create its own trust or grant itself Graph permissions. Entra setup requires an authorized Entra application owner/administrator or a separately authorized client. Issuer availability does not verify that Entra trust or consent exists.',
      documentation:
        'https://learn.microsoft.com/en-us/graph/api/application-post-federatedidentitycredentials?view=graph-rest-1.0',
    },
  };
}
