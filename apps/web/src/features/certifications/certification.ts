export type Campaign = {
  id: string;
  name: string;
  application_name?: string;
  application_id?: string;
  identity_type?: string;
  membership_type: 'all' | 'role' | 'authorization';
  identity_ids: string[];
  role_ids: string[];
  authorization_ids: string[];
  status: string;
  reviewer_mode: string;
  due_at: string;
  launched_at?: string;
  closed_at?: string;
  close_comment?: string;
  total?: number;
  pending?: number;
  needs_reviewer?: number;
  reviewer_names?: string[];
  reviewer_count?: number;
};
export type Item = {
  id: string;
  version: number;
  target_type: string;
  decision: string | null;
  comment: string | null;
  decided_at: string | null;
  reviewer_workgroup_id?: string | null;
  reviewer_workgroup_name?: string | null;
  reviewer_available?: boolean;
  decision_reviewer_name?: string | null;
  decision_workgroup_name?: string | null;
  reviewer_name: string | null;
  reviewer_status: string | null;
  reviewer_identity_id: string | null;
  resolution_reason: string | null;
  can_decide: boolean;
  snapshot: {
    identityName: string;
    targetName: string;
    source: string;
    reason: string;
    validUntil: string | null;
    entitlements: {
      id: string;
      name: string;
      application_id: string;
      application_name: string;
      privileged: boolean;
    }[];
    observations: {
      account_id: string;
      username: string;
      last_observed_at: string | null;
      entitlements: { id: string; observedAt: string }[];
    }[];
  };
  operations: {
    id: string;
    applicationId: string;
    fulfillment: string;
    error: string | null;
    verifiedAt: string | null;
    expectations?: { id: string; present: boolean }[];
  }[];
};
export type ReviewQueueItem = Item & {
  campaign_id: string;
  campaign_name: string;
  campaign_status: string;
  due_at: string;
};
