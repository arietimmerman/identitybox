/** Public federation metadata shared by the connector editor and assertion issuer. */
export const identityboxWorkloadAlias = 'identitybox';
export const workloadAudience = 'api://AzureADTokenExchange';
export function workloadSubject(tenant: string, directory: string, client: string): string {
  return `identitybox:tenant:${tenant.toLowerCase()}:entra:${directory.toLowerCase()}:${client.toLowerCase()}`;
}
