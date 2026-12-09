import { BadRequestException } from '@nestjs/common';
import { connectorManifest, type SettingsConnectorType } from './catalog';
import type { SettingsConfig } from './types';
import { validateObjectTypes } from '../object-types.config';

export function validateSettingsConfig(
  type: SettingsConnectorType,
  value: unknown,
): asserts value is SettingsConfig {
  const config = value as SettingsConfig;
  if (
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    config.version !== 1 ||
    Object.keys(config).some((key) => !['version', 'settings', 'objectTypes'].includes(key)) ||
    !config.settings ||
    typeof config.settings !== 'object' ||
    Array.isArray(config.settings)
  )
    throw new BadRequestException('Invalid connector settings configuration');
  const manifest = connectorManifest(type);
  if (Object.keys(config.settings).some((key) => !manifest.fields.some((f) => f.key === key)))
    throw new BadRequestException('Unsupported connector setting');
  for (const field of manifest.fields) {
    const value = config.settings[field.key];
    const visible = !field.when || config.settings[field.when.key] === field.when.value;
    const required = visible && (!field.optional || !!field.when);
    if (value === undefined && !required) continue;
    if (
      typeof value !== 'string' ||
      (required && !value.trim()) ||
      value.length > 2000 ||
      /[\r\n\0]/.test(value) ||
      (field.choices && !field.choices.some((choice) => choice.value === value))
    )
      throw new BadRequestException(`Configure ${field.label}`);
  }
  if (config.objectTypes !== undefined) {
    validateObjectTypes(config.objectTypes);
    // These native adapters implement user/group only. Custom collections belong in Web services.
    if (
      config.objectTypes.accounts.some((t) => t.key !== 'user' || t.operations || t.collection) ||
      config.objectTypes.entitlements.some(
        (t) => t.key !== 'group' || t.operations || t.collection || t.accountOperations,
      )
    )
      throw new BadRequestException(
        'This connector supports the user and group types without custom operations',
      );
  }
}
