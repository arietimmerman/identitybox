import {
  validateProtocolConfiguration,
  type WebProtocolConfig,
} from './web-protocol-configuration.registry';
import type { ApplicationObjectTypes } from '../../../contracts/application-object-types';
import { validateObjectTypes } from './object-types.config';
import { BadRequestException } from '@nestjs/common';
import { externalUrl } from '../../../platform/security/connector-network';
import { validateTransforms } from '../../../platform/transforms/core';

export const remoteActions = [
  'aggregate',
  'create',
  'update',
  'enable',
  'disable',
  'delete',
  'assign',
  'unassign',
] as const;

export type RemoteAction = (typeof remoteActions)[number];

export type NamedConnection = {
  label: string;
  baseUrl: string;
  auth: 'none' | 'bearer' | 'basic' | 'oauth2';
  username?: string;
  oauth2?: { tokenUrl: string; clientId: string; scope: string };
  /** Deployment-owned vault aliases only. Actual credentials never enter configuration. */
  credentialReference?: { provider: string; secret: string };
};
export type RemoteConnection = {
  connections?: Record<string, NamedConnection>;
  objectTypes?: ApplicationObjectTypes;
  baseUrl: string;
  auth: 'none' | 'bearer' | 'basic' | 'oauth2';
  username?: string;
  oauth2?: { tokenUrl: string; clientId: string; scope: string };
};

export type ScimConfig = RemoteConnection & {
  operations?: WebServicesConfig['operations'];
  usersPath: string;
  groupsPath: string;
  pageSize: number;
  aggregateGroups: boolean;
};

export type RecordTypeMapping = {
  /** Slash-separated path in the normalized account or entitlement record. */
  attribute: string;
  defaultType: string;
  rules: { value: string; type: string }[];
};
export type WebOperation = {
  typeMapping?: { accounts?: RecordTypeMapping; entitlements?: RecordTypeMapping };
  connection?: string;
  enabled: boolean;
  method: string;
  path: string;
  requestScript?: string;
  responseScript?: string;
};

export type WebServicesConfig = RemoteConnection & {
  operations: Partial<Record<RemoteAction, WebOperation>>;
  /** Versioned protocol defaults; explicit operations replace inherited operations. */
  protocol?: WebProtocolConfig;
};

export const object = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function fail(message: string): never {
  throw new BadRequestException(message);
}

export function remoteUrl(base: string, path: string): URL {
  const root = externalUrl(base);
  if (root.search || root.hash) fail('Base URL must not contain a query or fragment');
  if (typeof path !== 'string' || !path || path.length > 4000 || path.includes('\\'))
    fail('Invalid operation path');
  const prefix = root.pathname.replace(/\/$/, '') + '/';
  const url = externalUrl(new URL(path.replace(/^\/(?!\/)/, ''), root.origin + prefix).href);
  if (url.origin !== root.origin || !url.pathname.startsWith(prefix))
    fail('Requests must stay within the configured base URL');
  return url;
}

export function validateRemoteConfig(type: 'scim' | 'webservices', value: unknown): void {
  if (!object(value)) fail('Invalid connector configuration');
  const allowed = [
    'objectTypes',
    'connections',
    'baseUrl',
    'auth',
    'username',
    'oauth2',
    ...(type === 'scim'
      ? ['usersPath', 'groupsPath', 'pageSize', 'aggregateGroups', 'operations']
      : ['operations', 'protocol']),
  ];
  if (Object.keys(value).some((k) => !allowed.includes(k)))
    fail('Unsupported connector configuration field');
  if (typeof value.baseUrl !== 'string' || value.baseUrl.length > 2000) fail('Invalid base URL');
  remoteUrl(value.baseUrl, 'validation');
  validateNamedConnections(value.connections);
  if (value.objectTypes !== undefined)
    validateObjectTypes(
      value.objectTypes,
      value.baseUrl,
      type === 'webservices' && value.protocol?.type === 'entra',
      value.connections,
    );
  const configuredTypes = value.objectTypes ?? {
    accounts: [{ key: 'user' }],
    entitlements: [{ key: 'group' }],
  };
  for (const operation of [
    value.operations?.aggregate,
    ...[...configuredTypes.accounts, ...configuredTypes.entitlements].map(
      (t: any) => t.operations?.aggregate,
    ),
  ]) {
    for (const category of ['accounts', 'entitlements']) {
      const mapping = operation?.typeMapping?.[category];
      if (
        mapping &&
        [
          mapping.defaultType,
          ...(Array.isArray(mapping.rules) ? mapping.rules.map((rule: any) => rule.type) : []),
        ].some((key) => !configuredTypes[category].some((t: any) => t.key === key))
      )
        fail('Record type mapping must use configured object types');
    }
  }
  if (
    value.operations?.aggregate &&
    value.objectTypes &&
    [...value.objectTypes.accounts, ...value.objectTypes.entitlements].some(
      (t: any) => t.collection,
    )
  )
    fail('Built-in type collections require the default connector import');
  if (!['none', 'bearer', 'basic', 'oauth2'].includes(value.auth))
    fail('Choose an authentication method');
  if (value.auth === 'oauth2') {
    const oauth = value.oauth2;
    if (
      !object(oauth) ||
      Object.keys(oauth).some((k) => !['tokenUrl', 'clientId', 'scope'].includes(k))
    )
      fail('Invalid OAuth configuration');
    if (typeof oauth.tokenUrl !== 'string' || oauth.tokenUrl.length > 2000)
      fail('Invalid token URL');
    const tokenUrl = externalUrl(oauth.tokenUrl);
    if (tokenUrl.search) fail('Token URL cannot contain a query');
    for (const key of ['clientId', 'scope'])
      if (typeof oauth[key] !== 'string' || !oauth[key].trim() || oauth[key].length > 2000)
        fail('Invalid OAuth client or scope');
  } else if (value.oauth2 !== undefined) fail('OAuth settings require OAuth authentication');
  if (
    value.username !== undefined &&
    (typeof value.username !== 'string' ||
      value.username.length > 200 ||
      /[:\r\n]/.test(value.username))
  )
    fail('Invalid authentication username');
  if (value.auth === 'basic' && !value.username?.trim())
    fail('Basic authentication requires a username');
  if (type === 'scim') {
    for (const key of ['usersPath', 'groupsPath']) {
      remoteUrl(value.baseUrl, value[key]);
      if (/[?#{}]/.test(value[key]))
        fail('SCIM resource paths cannot contain queries or placeholders');
    }
    if (
      !Number.isInteger(value.pageSize) ||
      value.pageSize < 1 ||
      value.pageSize > 1000 ||
      typeof value.aggregateGroups !== 'boolean'
    )
      fail('Invalid SCIM pagination or group settings');
    if (value.operations !== undefined)
      validateWebOperations(value.baseUrl, value.operations, value.connections);
  } else {
    if (value.protocol !== undefined) {
      const protocol = value.protocol;
      if (!object(protocol) || protocol.version !== 1)
        fail('Unsupported connector protocol version');
      validateProtocolConfiguration(value);
    }
    validateWebOperations(value.baseUrl, value.operations, value.connections);
  }
}

export function validateNamedConnections(value: unknown) {
  if (value === undefined) return;
  if (!object(value) || Object.keys(value).length > 20)
    fail('Configure at most 20 named connections');
  for (const [key, connection] of Object.entries(value)) {
    if (
      !/^[a-z][a-z0-9_-]{0,63}$/.test(key) ||
      ['constructor', 'prototype', '__proto__', 'default'].includes(key) ||
      !object(connection)
    )
      fail('Invalid connection key');
    if (
      Object.keys(connection).some(
        (field) =>
          !['label', 'baseUrl', 'auth', 'username', 'oauth2', 'credentialReference'].includes(
            field,
          ),
      )
    )
      fail('Unsupported named connection field');
    const { label, credentialReference, ...settings } = connection;
    if (typeof label !== 'string' || !label.trim() || label.length > 120)
      fail('Connection name is required');
    validateRemoteConfig('webservices', { ...settings, operations: {} });
    if (
      settings.auth !== 'none' &&
      (!object(credentialReference) ||
        Object.keys(credentialReference).some((k) => !['provider', 'secret'].includes(k)) ||
        !['provider', 'secret'].every(
          (k) =>
            typeof credentialReference[k] === 'string' &&
            /^[a-zA-Z0-9_-]{1,100}$/.test(credentialReference[k]),
        ))
    )
      fail('Named connections require an approved vault credential reference');
  }
}
export function validateWebOperations(
  baseUrl: string,
  operations: unknown,
  connections?: Record<string, NamedConnection>,
): void {
  if (
    !object(operations) ||
    Object.keys(operations).some((k) => !remoteActions.includes(k as RemoteAction))
  )
    fail('Invalid web service operations');
  for (const [action, operation] of Object.entries(operations)) {
    if (
      !object(operation) ||
      Object.keys(operation).some(
        (k) =>
          ![
            'enabled',
            'method',
            'path',
            'requestScript',
            'responseScript',
            'connection',
            'typeMapping',
          ].includes(k),
      ) ||
      typeof operation.enabled !== 'boolean'
    )
      fail('Invalid operation configuration');
    if (operation.typeMapping !== undefined) {
      if (
        action !== 'aggregate' ||
        !object(operation.typeMapping) ||
        Object.keys(operation.typeMapping).some(
          (key) => !['accounts', 'entitlements'].includes(key),
        )
      )
        fail('Record type mapping belongs to aggregation');
      for (const mapping of Object.values(operation.typeMapping)) {
        if (
          !object(mapping) ||
          Object.keys(mapping).some(
            (key) => !['attribute', 'defaultType', 'rules'].includes(key),
          ) ||
          typeof mapping.attribute !== 'string' ||
          !/^[A-Za-z][A-Za-z0-9_]*(\/[A-Za-z][A-Za-z0-9_]*){0,10}$/.test(mapping.attribute) ||
          typeof mapping.defaultType !== 'string' ||
          !/^[a-z][a-z0-9_-]{0,63}$/.test(mapping.defaultType) ||
          !Array.isArray(mapping.rules) ||
          mapping.rules.length > 100 ||
          mapping.rules.some(
            (rule: unknown) =>
              !object(rule) ||
              Object.keys(rule).some((key) => !['value', 'type'].includes(key)) ||
              typeof rule.value !== 'string' ||
              rule.value.length > 1000 ||
              typeof rule.type !== 'string' ||
              !/^[a-z][a-z0-9_-]{0,63}$/.test(rule.type),
          )
        )
          fail('Invalid record type mapping');
      }
    }
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(operation.method))
      fail('Invalid operation method');
    if (
      operation.connection !== undefined &&
      (typeof operation.connection !== 'string' ||
        !Object.hasOwn(connections ?? {}, operation.connection))
    )
      fail('Unknown operation connection');
    remoteUrl(
      operation.connection ? connections![operation.connection].baseUrl : baseUrl,
      operation.path,
    );
    for (const key of ['requestScript', 'responseScript'])
      if (operation[key] !== undefined && operation[key] !== '') {
        try {
          validateTransforms([
            { op: 'javascript', runtime: 'identitybox-js-v1', code: operation[key] },
          ]);
        } catch {
          fail('Invalid operation JavaScript');
        }
      }
  }
}
