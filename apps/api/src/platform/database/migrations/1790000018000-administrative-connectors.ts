import { MigrationInterface, QueryRunner } from 'typeorm';

export class AdministrativeConnectors1790000018000 implements MigrationInterface {
 async up(q: QueryRunner): Promise<void> {
  await q.query(`ALTER TABLE applications DROP CONSTRAINT applications_connector_type_check;
   ALTER TABLE applications ADD CONSTRAINT applications_connector_type_check CHECK (connector_type IN ('csv','entra','scim','webservices','platform','workday','successfactors','bamboohr','ldap','aws-identity-center','azure-devops','atlassian','slack','notion','figma','asana','miro','datadog','github-enterprise','gitlab','zoom','okta','google-workspace','salesforce','servicenow','box','dropbox-business','zendesk','freshservice','smartsheet','webex','snowflake','tableau-cloud','adobe','aws-iam','bitwarden','duo','meraki','databricks','docusign','elasticsearch','grafana','jamf-pro','jumpcloud','keeper','lucid','monday','mongodb-atlas','new-relic','onelogin','pagerduty','pingone','splunk'))`);
 }
 async down(q: QueryRunner): Promise<void> {
  // Validate before dropping the expanded constraint, including outside a migration transaction.
  await q.query(`ALTER TABLE applications ADD CONSTRAINT applications_connector_type_previous_check CHECK (connector_type IN ('csv','entra','scim','webservices','platform','workday','successfactors','bamboohr','ldap','aws-identity-center','azure-devops','atlassian','slack','notion','figma','asana','miro','datadog','github-enterprise','gitlab','zoom','okta','google-workspace','salesforce','servicenow','box','dropbox-business','zendesk','freshservice','smartsheet','webex','snowflake','tableau-cloud'))`);
  await q.query(`ALTER TABLE applications DROP CONSTRAINT applications_connector_type_check;
   ALTER TABLE applications RENAME CONSTRAINT applications_connector_type_previous_check TO applications_connector_type_check`);
 }
}
