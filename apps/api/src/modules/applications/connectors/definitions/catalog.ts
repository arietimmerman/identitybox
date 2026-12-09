import { manifest as adobeManifest } from './adobe/manifest';
import { manifest as aws_iamManifest } from './aws-iam/manifest';
import { manifest as bitwardenManifest } from './bitwarden/manifest';
import { manifest as duoManifest } from './duo/manifest';
import { manifest as merakiManifest } from './meraki/manifest';
import { manifest as databricksManifest } from './databricks/manifest';
import { manifest as docusignManifest } from './docusign/manifest';
import { manifest as elasticsearchManifest } from './elasticsearch/manifest';
import { manifest as grafanaManifest } from './grafana/manifest';
import { manifest as jamf_proManifest } from './jamf-pro/manifest';
import { manifest as jumpcloudManifest } from './jumpcloud/manifest';
import { manifest as keeperManifest } from './keeper/manifest';
import { manifest as lucidManifest } from './lucid/manifest';
import { manifest as mondayManifest } from './monday/manifest';
import { manifest as mongodb_atlasManifest } from './mongodb-atlas/manifest';
import { manifest as new_relicManifest } from './new-relic/manifest';
import { manifest as oneloginManifest } from './onelogin/manifest';
import { manifest as pagerdutyManifest } from './pagerduty/manifest';
import { manifest as pingoneManifest } from './pingone/manifest';
import { manifest as splunkManifest } from './splunk/manifest';
import { manifest as SalesforceConnectorManifest } from './salesforce/manifest';
import { manifest as ServiceNowConnectorManifest } from './servicenow/manifest';
import { manifest as BoxConnectorManifest } from './box/manifest';
import { manifest as DropboxBusinessConnectorManifest } from './dropbox-business/manifest';
import { manifest as ZendeskConnectorManifest } from './zendesk/manifest';
import { manifest as FreshserviceConnectorManifest } from './freshservice/manifest';
import { manifest as SmartsheetConnectorManifest } from './smartsheet/manifest';
import { manifest as WebexConnectorManifest } from './webex/manifest';
import { manifest as SnowflakeConnectorManifest } from './snowflake/manifest';
import { manifest as TableauCloudConnectorManifest } from './tableau-cloud/manifest';
import { manifest as notionManifest } from './notion/manifest';
import { manifest as figmaManifest } from './figma/manifest';
import { manifest as asanaManifest } from './asana/manifest';
import { manifest as miroManifest } from './miro/manifest';
import { manifest as datadogManifest } from './datadog/manifest';
import { manifest as githubEnterpriseManifest } from './github-enterprise/manifest';
import { manifest as gitlabManifest } from './gitlab/manifest';
import { manifest as zoomManifest } from './zoom/manifest';
import { manifest as oktaManifest } from './okta/manifest';
import { manifest as googleWorkspaceManifest } from './google-workspace/manifest';
import { manifest as csvManifest } from './csv/manifest';
import { manifest as entraManifest } from './entra/manifest';
import { manifest as scimManifest } from './scim/manifest';
import { manifest as webservicesManifest } from './webservices/manifest';
import { manifest as platformManifest } from './platform/manifest';
import { manifest as workday } from './workday/manifest';
import { manifest as successFactors } from './successfactors/manifest';
import { manifest as bambooHr } from './bamboohr/manifest';
import { manifest as ldap } from './ldap/manifest';
import { manifest as awsIdentityCenter } from './aws-identity-center/manifest';
import { manifest as azureDevOps } from './azure-devops/manifest';
import { manifest as atlassian } from './atlassian/manifest';
import { manifest as slack } from './slack/manifest';
import type { SettingsConfig, ConnectorManifest } from './types';
export const settingsConnectorManifests = [
  adobeManifest,
  aws_iamManifest,
  bitwardenManifest,
  duoManifest,
  merakiManifest,
  databricksManifest,
  docusignManifest,
  elasticsearchManifest,
  grafanaManifest,
  jamf_proManifest,
  jumpcloudManifest,
  keeperManifest,
  lucidManifest,
  mondayManifest,
  mongodb_atlasManifest,
  new_relicManifest,
  oneloginManifest,
  pagerdutyManifest,
  pingoneManifest,
  splunkManifest,

  SalesforceConnectorManifest,
  ServiceNowConnectorManifest,
  BoxConnectorManifest,
  DropboxBusinessConnectorManifest,
  ZendeskConnectorManifest,
  FreshserviceConnectorManifest,
  SmartsheetConnectorManifest,
  WebexConnectorManifest,
  SnowflakeConnectorManifest,
  TableauCloudConnectorManifest,

  notionManifest,
  figmaManifest,
  asanaManifest,
  miroManifest,
  datadogManifest,
  githubEnterpriseManifest,
  gitlabManifest,
  zoomManifest,
  oktaManifest,
  googleWorkspaceManifest,

  workday,
  successFactors,
  bambooHr,
  ldap,
  awsIdentityCenter,
  azureDevOps,
  atlassian,
  slack,
] as const satisfies readonly ConnectorManifest[];
export type SettingsConnectorType = (typeof settingsConnectorManifests)[number]['id'];
export const settingsConnectorTypes = settingsConnectorManifests.map(
  (m) => m.id,
) as SettingsConnectorType[];
export const connectorManifests = [
  csvManifest,
  entraManifest,
  scimManifest,
  webservicesManifest,
  platformManifest,
  ...settingsConnectorManifests,
] as const satisfies readonly ConnectorManifest[];
export type ConnectorType = (typeof connectorManifests)[number]['id'];
export const connectorTypes = connectorManifests.map((m) => m.id);
export function isSettingsConnectorType(type: unknown): type is SettingsConnectorType {
  return settingsConnectorTypes.includes(type as SettingsConnectorType);
}
export function connectorManifest(type: string): ConnectorManifest {
  const result = connectorManifests.find((m) => m.id === type);
  if (!result) throw new Error('Unknown connector definition');
  return result;
}
export function settingsDefaults(type: SettingsConnectorType): SettingsConfig {
  return {
    version: 1,
    settings: Object.fromEntries(
      connectorManifest(type).fields.map((f) => [f.key, f.default ?? '']),
    ),
  };
}

export const selectableConnectorManifests = connectorManifests.filter(
  (manifest: ConnectorManifest) => manifest.selectable !== false,
);
