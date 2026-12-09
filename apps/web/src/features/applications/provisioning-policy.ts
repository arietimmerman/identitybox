import type { AttributeMapping } from '../../../../api/src/modules/applications/connectors/config';

export type ProvisionAction = 'create' | 'update' | 'enable' | 'disable' | 'delete';
export type ProvisionRule = AttributeMapping & { required: boolean };
export type ProvisioningPolicy = {
  accountType: string;
  enabled: boolean;
  mappings: Record<ProvisionAction, ProvisionRule[]>;
};
