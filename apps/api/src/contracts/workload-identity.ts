/** Public metadata from deployment-managed workload issuers. */
export type WorkloadFederationInfo = {
  available: boolean;
  issuer?: string;
  tenant?: string;
  audience?: string;
};
