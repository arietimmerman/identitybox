import type { WorkflowStep } from './workflow';
export type InsightItem = {
  id: string;
  identityName?: string;
  identityEmail?: string | null;
  identityId: string;
  action: string;
  targetName?: string;
  targetType?: string;
  targetId: string;
  status: string;
  reason?: string;
  workflowId: string;
  workflowSteps: WorkflowStep[];
  currentStep: number;
  skippedSteps?: number[];
  formResponses?: import('./workflow').FormResponses;
  approvals: {
    id: string;
    stepIndex: number;
    approverName?: string;
    approverIdentityId: string;
    status: string;
    comment?: string;
    decidedAt?: string | null;
  }[];
  fulfillmentNote?: string;
  fulfillment: {
    id: string;
    status: string;
    fulfillment: string;
    error?: string;
    verifiedAt?: string | null;
    attestedAt?: string | null;
  }[];
};
/** Use the submitted workflow snapshot, never a subsequently edited workflow. */
export function stepState(
  item: Pick<InsightItem, 'currentStep' | 'status' | 'skippedSteps'>,
  index: number,
) {
  if (item.skippedSteps?.includes(index)) return 'Skipped';
  if (index < item.currentStep) return 'Completed';
  if (item.status !== 'pending') return index === item.currentStep ? item.status : 'Not reached';
  return index === item.currentStep ? 'In progress' : 'Upcoming';
}
