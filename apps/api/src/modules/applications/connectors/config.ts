import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  AttributeMapping,
  evaluateSync,
  prepareRules,
  validateRules,
} from '../../../platform/transforms/core';
import type { SettingsConfig } from './definitions/types';
import type { CsvConfig } from './definitions/csv/configuration';
import type { EntraConfig } from './definitions/entra/configuration';
import type { ScimConfig, WebServicesConfig } from './remote-config';
export type { ConnectorType } from './definitions/catalog';
export type { ScimConfig, WebServicesConfig } from './remote-config';
export type { AttributeMapping, RefreshRule, Transform } from '../../../platform/transforms/core';
export type PlatformConfig = Record<string, never>;
export type ConnectorConfig =
  | SettingsConfig
  | CsvConfig
  | EntraConfig
  | ScimConfig
  | WebServicesConfig
  | PlatformConfig;
export function validateMappings(value: unknown): asserts value is AttributeMapping[] {
  try {
    validateRules(value);
  } catch (error) {
    throw new BadRequestException((error as Error).message);
  }
}

export function stampMappings(rules: AttributeMapping[]) {
  for (const rule of rules)
    for (const step of rule.transforms)
      if (step.op === 'javascript') {
        step.scriptHash = createHash('sha256').update(step.code!).digest('hex');
      }
}

export function mapAttributes(
  attributes: Record<string, unknown>,
  mappings: AttributeMapping[],
): Record<string, unknown> {
  try {
    return evaluateSync(prepareRules(attributes, mappings)).mapped;
  } catch (error) {
    throw new BadRequestException((error as Error).message);
  }
}
