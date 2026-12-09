import { AdministrativeConnectors1790000018000 } from './migrations/1790000018000-administrative-connectors';
import { PlatformBrand1790000017000 } from './migrations/1790000017000-platform-brand';
import { DefaultRemovalWorkflow1790000016000 } from './migrations/1790000016000-default-removal-workflow';
import { ProvisioningInheritedEvidence1790000015000 } from './migrations/1790000015000-provisioning-inherited-evidence';
import { CurrentReleasePolicy1790000014000 } from './migrations/1790000014000-current-release-policy';
import { ReleaseLines1790000013000 } from './migrations/1790000013000-release-lines';
import { TenantHosting1790000012000 } from './migrations/1790000012000-tenant-hosting';
import { PublicMcp1790000011000 } from './migrations/1790000011000-public-mcp';
import { MissingAccountPolicy1790000010000 } from './migrations/1790000010000-missing-account-policy';
import { WorkflowForms1790000009000 } from './migrations/1790000009000-workflow-forms';
import { EnterpriseConnectors1790000008000 } from './migrations/1790000008000-enterprise-connectors';
import { IdentityRelationships1790000007000 } from './migrations/1790000007000-identity-relationships';
import { CredentialProviderLinks1790000006000 } from './migrations/1790000006000-credential-provider-links';
import { OAuthImpersonation1790000005000 } from './migrations/1790000005000-oauth-impersonation';
import { OAuthHardening1790000004000 } from './migrations/1790000004000-oauth-hardening';
import { DemoPublisher1790000003000 } from './migrations/1790000003000-demo-publisher';
import { TenantLifecycle1790000002000 } from './migrations/1790000002000-tenant-lifecycle';
import { Baseline1790000000000 } from './migrations/1790000000000-baseline';
import { BatchedInventoryHistory1790000001000 } from './migrations/1790000001000-batched-inventory-history';

export const databaseMigrations = [
  Baseline1790000000000,
  BatchedInventoryHistory1790000001000,
  TenantLifecycle1790000002000,
  DemoPublisher1790000003000,
  OAuthHardening1790000004000,
  OAuthImpersonation1790000005000,
  CredentialProviderLinks1790000006000,
  IdentityRelationships1790000007000,
  EnterpriseConnectors1790000008000,
  WorkflowForms1790000009000,
  MissingAccountPolicy1790000010000,
  PublicMcp1790000011000,
  TenantHosting1790000012000,
  ReleaseLines1790000013000,
  CurrentReleasePolicy1790000014000,
  ProvisioningInheritedEvidence1790000015000,
  DefaultRemovalWorkflow1790000016000,
  PlatformBrand1790000017000,
  AdministrativeConnectors1790000018000,
];
