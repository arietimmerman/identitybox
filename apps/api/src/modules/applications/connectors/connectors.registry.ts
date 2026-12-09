import { registration as adobeRegistration } from './definitions/adobe/registration';
import { registration as aws_iamRegistration } from './definitions/aws-iam/registration';
import { registration as bitwardenRegistration } from './definitions/bitwarden/registration';
import { registration as duoRegistration } from './definitions/duo/registration';
import { registration as merakiRegistration } from './definitions/meraki/registration';
import { registration as databricksRegistration } from './definitions/databricks/registration';
import { registration as docusignRegistration } from './definitions/docusign/registration';
import { registration as elasticsearchRegistration } from './definitions/elasticsearch/registration';
import { registration as grafanaRegistration } from './definitions/grafana/registration';
import { registration as jamf_proRegistration } from './definitions/jamf-pro/registration';
import { registration as jumpcloudRegistration } from './definitions/jumpcloud/registration';
import { registration as keeperRegistration } from './definitions/keeper/registration';
import { registration as lucidRegistration } from './definitions/lucid/registration';
import { registration as mondayRegistration } from './definitions/monday/registration';
import { registration as mongodb_atlasRegistration } from './definitions/mongodb-atlas/registration';
import { registration as new_relicRegistration } from './definitions/new-relic/registration';
import { registration as oneloginRegistration } from './definitions/onelogin/registration';
import { registration as pagerdutyRegistration } from './definitions/pagerduty/registration';
import { registration as pingoneRegistration } from './definitions/pingone/registration';
import { registration as splunkRegistration } from './definitions/splunk/registration';
import { registration as SalesforceConnectorRegistration } from './definitions/salesforce/registration';
import { registration as ServiceNowConnectorRegistration } from './definitions/servicenow/registration';
import { registration as BoxConnectorRegistration } from './definitions/box/registration';
import { registration as DropboxBusinessConnectorRegistration } from './definitions/dropbox-business/registration';
import { registration as ZendeskConnectorRegistration } from './definitions/zendesk/registration';
import { registration as FreshserviceConnectorRegistration } from './definitions/freshservice/registration';
import { registration as SmartsheetConnectorRegistration } from './definitions/smartsheet/registration';
import { registration as WebexConnectorRegistration } from './definitions/webex/registration';
import { registration as SnowflakeConnectorRegistration } from './definitions/snowflake/registration';
import { registration as TableauCloudConnectorRegistration } from './definitions/tableau-cloud/registration';
import { sandboxGuard } from './sandbox.connector';
import { registration as notion } from './definitions/notion/registration';
import { registration as figma } from './definitions/figma/registration';
import { registration as asana } from './definitions/asana/registration';
import { registration as miro } from './definitions/miro/registration';
import { registration as datadog } from './definitions/datadog/registration';
import { registration as githubEnterprise } from './definitions/github-enterprise/registration';
import { registration as gitlab } from './definitions/gitlab/registration';
import { registration as zoom } from './definitions/zoom/registration';
import { registration as okta } from './definitions/okta/registration';
import { registration as googleWorkspace } from './definitions/google-workspace/registration';
import type { ConnectorConfig } from './config';
import { BadRequestException } from '@nestjs/common';
import type { BasicConnector, ConnectorContext } from './basic.connector';
import type { ConnectorType } from './definitions/catalog';
import type { ConnectorRegistration } from './connector-registration';
import { registration as csv } from './definitions/csv/registration';
import { registration as entra } from './definitions/entra/registration';
import { registration as scim } from './definitions/scim/registration';
import { registration as webservices } from './definitions/webservices/registration';
import { registration as platform } from './definitions/platform/registration';
import { registration as workday } from './definitions/workday/registration';
import { registration as successFactors } from './definitions/successfactors/registration';
import { registration as bambooHr } from './definitions/bamboohr/registration';
import { registration as ldap } from './definitions/ldap/registration';
import { registration as awsIdentityCenter } from './definitions/aws-identity-center/registration';
import { registration as azureDevOps } from './definitions/azure-devops/registration';
import { registration as atlassian } from './definitions/atlassian/registration';
import { registration as slack } from './definitions/slack/registration';

/** Explicit trusted assembly. Configuration cannot import executable modules. */
export const connectorRegistry: Readonly<Record<ConnectorType, ConnectorRegistration>> =
  Object.freeze({
    adobe: adobeRegistration,
    'aws-iam': aws_iamRegistration,
    bitwarden: bitwardenRegistration,
    duo: duoRegistration,
    meraki: merakiRegistration,
    databricks: databricksRegistration,
    docusign: docusignRegistration,
    elasticsearch: elasticsearchRegistration,
    grafana: grafanaRegistration,
    'jamf-pro': jamf_proRegistration,
    jumpcloud: jumpcloudRegistration,
    keeper: keeperRegistration,
    lucid: lucidRegistration,
    monday: mondayRegistration,
    'mongodb-atlas': mongodb_atlasRegistration,
    'new-relic': new_relicRegistration,
    onelogin: oneloginRegistration,
    pagerduty: pagerdutyRegistration,
    pingone: pingoneRegistration,
    splunk: splunkRegistration,

    salesforce: SalesforceConnectorRegistration,
    servicenow: ServiceNowConnectorRegistration,
    box: BoxConnectorRegistration,
    'dropbox-business': DropboxBusinessConnectorRegistration,
    zendesk: ZendeskConnectorRegistration,
    freshservice: FreshserviceConnectorRegistration,
    smartsheet: SmartsheetConnectorRegistration,
    webex: WebexConnectorRegistration,
    snowflake: SnowflakeConnectorRegistration,
    'tableau-cloud': TableauCloudConnectorRegistration,

    notion: notion,
    figma: figma,
    asana: asana,
    miro: miro,
    datadog: datadog,
    'github-enterprise': githubEnterprise,
    gitlab: gitlab,
    zoom: zoom,
    okta: okta,
    'google-workspace': googleWorkspace,

    csv: csv,
    entra: entra,
    scim: scim,
    webservices: webservices,
    platform: platform,
    workday: workday,
    successfactors: successFactors,
    bamboohr: bambooHr,
    ldap: ldap,
    'aws-identity-center': awsIdentityCenter,
    'azure-devops': azureDevOps,
    atlassian: atlassian,
    slack: slack,
  });
export function createConnector(
  type: ConnectorType,
  config: unknown,
  context: ConnectorContext,
): BasicConnector {
  const registration = Object.hasOwn(connectorRegistry, type) ? connectorRegistry[type] : undefined;
  if (!registration) throw new BadRequestException('Unsupported connector type');
  const connector = registration.create(config, context);
  return type === 'platform' ? connector : sandboxGuard(connector, context, type === 'csv');
}

export function validateConfig(
  type: ConnectorType,
  config: unknown,
): asserts config is ConnectorConfig {
  const registration = Object.hasOwn(connectorRegistry, type) ? connectorRegistry[type] : undefined;
  if (!registration) throw new BadRequestException('Unsupported connector type');
  registration.validate(config);
}
