import { Body, Controller, Get, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { IsObject } from 'class-validator';
import { AuthGuard } from '../authentication/auth.guard';
import { TenantAdminGuard } from '../authentication/tenant-admin.guard';
import {
  connectorManifests,
  settingsDefaults,
  isSettingsConnectorType,
  type ConnectorType,
} from './connectors/definitions/catalog';
import { configurationSchemas } from '../../contracts/configuration-schemas.generated';
import { validateConfig } from './connectors/connectors.registry';
class ConfigurationBody {
  @IsObject() config!: Record<string, unknown>;
}
const schemaNames: Record<string, string> = {
  csv: 'CsvConfig',
  entra: 'EntraConfig',
  scim: 'ScimConfig',
  webservices: 'WebServicesConfig',
};
@Controller('connectors')
@UseGuards(AuthGuard, TenantAdminGuard)
export class ConnectorsController {
  @Get() list() {
    return {
      items: connectorManifests,
      configurationSchemas: Object.keys(configurationSchemas),
      note: 'Actions describe potential capabilities. Actual operations depend on configuration. Platform is built in and cannot be selected for new applications.',
    };
  }
  @Get('schemas/:name') schema(@Param('name') name: string) {
    if (!Object.hasOwn(configurationSchemas, name))
      throw new NotFoundException('Configuration schema not found');
    return {
      name,
      schema: configurationSchemas[name],
      note: 'Structural schema generated from the application contracts. Domain validation also enforces constraints and references.',
    };
  }
  @Get(':id') detail(@Param('id') id: string) {
    const manifest: import('./connectors/definitions/types').ConnectorManifest | undefined =
      connectorManifests.find((m) => m.id === id);
    if (!manifest) throw new NotFoundException('Connector not found');
    const name = isSettingsConnectorType(id) ? 'SettingsConfig' : schemaNames[id];
    return {
      ...manifest,
      configSchema: name
        ? configurationSchemas[name]
        : { type: 'object', additionalProperties: false },
      ...(isSettingsConnectorType(id) ? { defaultConfig: settingsDefaults(id) } : {}),
      ...manifest.configurationHelp,
      credentialInstructions:
        manifest.credentialInstructions ??
        'Use ApplicationBody.clientSecret for the write-only credential or credentialReference for a configured external credential provider. Never put secrets in connectorConfig. Conditional field requirements are described by fields[].when; validate before saving.',
      onboarding: {
        questions: [
          'Confirm application name, owner, and inventory, authoritative-source or provisioning goal.',
          'Read configSchema and fields, including defaults, optional and when conditions; ask only for missing applicable settings.',
          'Read credentialLabel, credentialHelp and documentation to establish credential format and provider permissions for the requested operations.',
        ],
        operations: {
          validate: {
            method: 'POST',
            path: `/api/v1/connectors/${id}/validate`,
            body: { config: 'connector configuration' },
          },
          testConnection: { method: 'POST', path: '/api/v1/applications/:id/test-connection' },
          previewAccounts: { method: 'POST', path: '/api/v1/applications/:id/preview-accounts' },
        },
        testInstructions:
          'Save the application first. Discover operation input schemas. Remote tests use saved credentials and an empty body; file connectors accept csv. Testing uses account sampling, never provisioning. Local inventory samples do not establish remote connectivity. Unsupported sampling is a limitation, not a successful test. Never fall back to aggregation or writes automatically.',
        iteration:
          'Local validation checks configuration only. On failure inspect the error and connector documentation, correct relevant settings with the latest application version, then repeat. A successful sample does not prove full aggregation, entitlement reads or write permissions. Respect configured operations and operationNotes; actions are potential capabilities only.',
      },
      relatedSchemas: [
        'ApplicationObjectTypes',
        'CorrelationConfig',
        'AuthoritativeSourceConfig',
        'PolicyConfiguration',
        'AttributeMapping',
        'RefreshRule',
        'AccountSchema',
      ],
    };
  }
  @Post(':id/validate') validate(@Param('id') id: string, @Body() body: ConfigurationBody) {
    validateConfig(id as ConnectorType, body.config);
    return {
      valid: true,
      note: 'Configuration shape and local constraints validated; remote credentials and connectivity were not tested.',
    };
  }
}
