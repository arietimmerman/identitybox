import type { ApplicationObjectTypes } from '../../../../contracts/application-object-types';
import type { RemoteAction } from '../remote-config';

/** Browser-safe connector settings contract. Secrets always use the application credential store. */
export type SettingsConfig = {
  version: 1;
  settings: Record<string, string>;
  objectTypes?: ApplicationObjectTypes;
};
export type ConnectorField = {
  key: string;
  label: string;
  default?: string;
  placeholder?: string;
  immutable?: boolean;
  optional?: boolean;
  choices?: readonly { value: string; label: string }[];
  when?: { key: string; value: string };
};
export type ConnectorManifest = {
  id: string;
  parent: 'basic' | 'webservices' | 'scim';
  editor: 'csv' | 'remote' | 'settings' | 'platform';
  selectable?: boolean;
  label: string;
  description: string;
  documentation: string;
  credentialLabel: string;
  configurationHelp?: Record<string, unknown>;
  credentialInstructions?: string;
  credentialMultiline?: boolean;
  nestedAccountMappings?: boolean;
  credentialHelp?: string;
  operationNotes?: Partial<Record<RemoteAction, string>>;
  fields: readonly ConnectorField[];
  /** Potential operations; an executing instance determines availability from its configuration. */
  actions: readonly RemoteAction[];
};
