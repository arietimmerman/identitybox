export type FulfillmentGroup =
  | 'needs_attention'
  | 'in_progress'
  | 'awaiting_verification'
  | 'verified';
export type Operation = {
  id: string;
  application_id: string;
  identity_id: string | null;
  account_id: string | null;
  application_name: string;
  identity_name: string | null;
  account_type: string | null;
  request_action: string;
  access_name: string | null;
  access_count: number;
  status: string;
  fulfillment: string;
  created_at: string;
};
export type OperationDetail = Operation & {
  error: string | null;
  account_name: string | null;
  attested_at: string | null;
  attestation: string | null;
  verified_at: string | null;
  finished_at: string | null;
  attempts: number;
  owner_name: string | null;
  owner_workgroup_name: string | null;
  request_id: string | null;
  certification_item_id: string | null;
  campaign_id: string | null;
  entitlement_count: number;
  origin: {
    type: string;
    sourceId?: string;
    reason?: string;
    actor?: string;
    recordedAt?: string;
    correlationId?: string;
  };
};
export type Page<T> = { items: T[]; total: number; offset: number; limit: number };
export type Queue = Page<Operation> & { counts: Record<FulfillmentGroup, number> };
export const groups: { key: FulfillmentGroup; label: string }[] = [
  { key: 'needs_attention', label: 'Needs attention' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'awaiting_verification', label: 'Awaiting verification' },
  { key: 'verified', label: 'Verified' },
];
export function operationStatus(op: Operation) {
  return op.status === 'failed' && op.fulfillment !== 'verified' ? 'failed' : op.fulfillment;
}
export function statusLabel(op: Operation) {
  const status = operationStatus(op);
  return (
    (
      {
        manual: 'Manual change required',
        needs_account: 'Select account',
        pending: 'In progress',
        unverified: 'In progress',
        failed: 'Failed',
        awaiting_verification: 'Awaiting verification',
        verified: 'Verified',
      } as Record<string, string>
    )[status] || 'In progress'
  );
}
export const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : 'Not recorded';
