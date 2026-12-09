/** Durable source references; never include attribute values, credentials or rule code. */
export type ProvisioningOrigin = {
  type:
    | 'access_request'
    | 'certification_decision'
    | 'automatic_role_assignment'
    | 'role_change'
    | 'attribute_sync'
    | 'lifecycle'
    | 'aggregation'
    | 'manual';
  sourceId: string;
  reason: string;
  sourceVersion?: number;
  assignmentIds?: string[];
  refreshTaskId?: string;
  accountId?: string;
};

export type RecordedProvisioningOrigin = ProvisioningOrigin & {
  actor?: string;
  correlationId?: string;
  recordedAt?: string;
};
