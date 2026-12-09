import type { Component } from 'vue';
import type { WebServicesConfig } from '../../../../../api/src/modules/applications/connectors/remote-config';
import EntraConnectionFields from './EntraConnectionFields.vue';
/** Trusted composition only: provider UI stays in its own component. */
export const connectionEditors: Partial<
  Record<NonNullable<WebServicesConfig['protocol']>['type'], Component>
> = { entra: EntraConnectionFields };
