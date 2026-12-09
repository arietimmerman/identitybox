import type { SettingsConnectorType } from '../../../../api/src/modules/applications/connectors/definitions/catalog';
import type { SettingsConfig } from '../../../../api/src/modules/applications/connectors/definitions/types';
import type { AccountSchema } from '../../../../api/src/contracts/account-schema';
import type { AuthoritativeSourceConfig } from '../../../../api/src/modules/applications/authoritative-source.types';
import type { CorrelationConfig } from '../../../../api/src/modules/applications/correlation.types';
import type { CsvConfig } from '../../../../api/src/modules/applications/connectors/definitions/csv/configuration';
import type { EntraConfig } from '../../../../api/src/modules/applications/connectors/definitions/entra/configuration';
import type {
  ScimConfig,
  WebServicesConfig,
} from '../../../../api/src/modules/applications/connectors/remote-config';
export type Application = {
  id: string;
  name: string;
  description: string | null;
  ownerIdentityId: string | null;
  ownerWorkgroupId: string | null;
  status: 'active' | 'inactive' | 'archived';
  version: number;
  authoritativeSource: AuthoritativeSourceConfig | null;
  missingAccountAction: 'keep' | 'disable' | 'delete';
  missingAccountThresholdPercent?: number | null;
  correlationConfig: CorrelationConfig;
  accountSchema?: AccountSchema;
} & (
  | { connectorType: SettingsConnectorType; connectorConfig: SettingsConfig }
  | { connectorType: 'platform'; connectorConfig: Record<string, never> }
  | { connectorType: 'csv'; connectorConfig: CsvConfig }
  | { connectorType: 'entra'; connectorConfig: EntraConfig }
  | { connectorType: 'scim'; connectorConfig: ScimConfig }
  | { connectorType: 'webservices'; connectorConfig: WebServicesConfig }
  | { connectorType: null; connectorConfig: Record<string, never> }
);
