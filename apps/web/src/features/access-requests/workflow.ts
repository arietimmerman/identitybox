import type { WorkflowStep } from '../../../../api/src/contracts/workflow';
export type {
  Approver,
  Recipient,
  WorkflowStep,
  WorkflowForm,
  FormField,
  FormAnswers,
  FormResponses,
  StepCondition,
} from '../../../../api/src/contracts/workflow';
export type Workflow = {
  id: string;
  name: string;
  active: boolean;
  version: number;
  steps: WorkflowStep[];
};

export function formAnswerLabel(value: unknown) {
  return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : (value ?? '—');
}
