import type { ConnectorManifest } from '../types';
export const manifest = {
  id: 'aws-iam',
  label: 'AWS IAM',
  parent: 'webservices',
  editor: 'settings',
  nestedAccountMappings: true,
  description:
    'IAM users, groups and direct memberships in one AWS account; excludes effective policy evaluation and Identity Center.',
  documentation: 'https://docs.aws.amazon.com/IAM/latest/APIReference/',
  credentialLabel: 'JSON: accessKeyId, secretAccessKey, optional sessionToken',
  credentialMultiline: true,
  credentialInstructions:
    'Use a dedicated administrator integration with the inventory and enabled write permissions. Store secrets in the application credential or approved vault reference. Rotate supplied access tokens before expiry.',
  configurationHelp: {
    scope:
      'IAM users, groups and direct memberships in one AWS account; excludes effective policy evaluation and Identity Center.',
    setup:
      'Use the official @aws-sdk/client-iam SDK with an explicit JSON credential (accessKeyId, secretAccessKey, optional sessionToken). No host credential chain is used. Set accountId to the 12-digit AWS account ID. Grant iam:ListUsers, iam:ListGroups and iam:GetGroup for inventory, plus iam:AddUserToGroup and iam:RemoveUserFromGroup for writes. ARNs are checked against accountId before emitting inventory or writing. External IDs are stable UserId/GroupId values; names are resolved before writes. SDK retries are disabled; all signed requests pass through the existing bounded HTTP boundary. IAM users have unknown status because a user may have multiple independent credentials. This connector does not create, disable or issue credentials.',
  },
  fields: [
    {
      key: 'baseUrl',
      label: 'API endpoint',
      default: 'https://iam.amazonaws.com',
      immutable: true,
    },
    {
      key: 'accountId',
      label: 'AWS account ID',
      default: '123456789012',
      immutable: true,
    },
  ],
  actions: ['aggregate', 'assign', 'unassign'],
} as const satisfies ConnectorManifest;
