import { MigrationInterface, QueryRunner } from 'typeorm';
export class EnterpriseConnectors1790000008000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE applications DROP CONSTRAINT applications_connector_type_check;
      ALTER TABLE applications ADD CONSTRAINT applications_connector_type_check CHECK (connector_type IN ('csv','entra','scim','webservices','platform','workday','successfactors','bamboohr','ldap','aws-identity-center','azure-devops','atlassian','slack','notion','figma','asana','miro','datadog','github-enterprise','gitlab','zoom','okta','google-workspace','salesforce','servicenow','box','dropbox-business','zendesk','freshservice','smartsheet','webex','snowflake','tableau-cloud'))`);
  }
  async down(q: QueryRunner): Promise<void> {
    // Adding the old constraint fails atomically if any new connector is still in use.
    await q.query(`ALTER TABLE applications DROP CONSTRAINT applications_connector_type_check;
      ALTER TABLE applications ADD CONSTRAINT applications_connector_type_check CHECK (connector_type IN ('csv','entra','scim','webservices','platform','workday','successfactors','bamboohr','ldap','aws-identity-center','azure-devops','atlassian','slack','notion','figma','asana','miro','datadog','github-enterprise','gitlab','zoom','okta','google-workspace'))`);
  }
}
