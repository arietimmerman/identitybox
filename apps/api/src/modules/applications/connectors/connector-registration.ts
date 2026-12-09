import type { Type } from '@nestjs/common';
import type { BasicConnector, ConnectorContext, ConnectorDefinition } from './basic.connector';
import type { ConnectorManifest } from './definitions/types';
import type { ConnectorType } from './definitions/catalog';
export type ConnectorRegistration = {
  readonly operations?: readonly Type[];
  readonly manifest: ConnectorManifest;
  readonly definition: ConnectorDefinition;
  validate(value: unknown): void;
  create(value: unknown, context: ConnectorContext): BasicConnector;
};
export function definitionMetadata(manifest: ConnectorManifest): ConnectorDefinition {
  return Object.freeze<ConnectorDefinition>({
    id: manifest.id as ConnectorType,
    label: manifest.label,
    version: 1,
    parent: { id: manifest.parent, version: 1 },
  });
}
export function defineConnector<C>(
  manifest: ConnectorManifest,
  validate: (value: unknown) => asserts value is C,
  create: (config: C, context: ConnectorContext) => BasicConnector,
  options: { operations?: readonly Type[] } = {},
): ConnectorRegistration {
  return Object.freeze({
    manifest,
    ...options,
    definition: definitionMetadata(manifest),
    validate,
    create(value: unknown, context: ConnectorContext) {
      validate(value);
      return create(value, context);
    },
  });
}
