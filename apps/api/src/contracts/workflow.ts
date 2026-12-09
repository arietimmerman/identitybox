export type FormField = {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'checkbox';
  required?: boolean;
  help?: string;
  options?: string[];
};
export type WorkflowForm = {
  key: string;
  title: string;
  description?: string;
  fields: FormField[];
};
export type FormAnswers = Record<string, string | number | boolean>;
export type FormResponse = { answers: FormAnswers; submittedAt: string; submittedBy: string };
export type FormResponses = Record<string, FormResponse>;
export type StepCondition = {
  form: string;
  field: string;
  operator: 'equals' | 'notEquals';
  value: string | number | boolean;
};
export type Approver = {
  type: 'subjectOwner' | 'manager' | 'targetOwner' | 'identity' | 'workgroup';
  identityId?: string;
  workgroupId?: string;
};
export type Recipient = {
  type: 'requester' | 'subject' | 'approvers' | 'identity' | 'workgroup';
  identityId?: string;
  workgroupId?: string;
};
export type WorkflowStep = { when?: StepCondition } & (
  | {
      type: 'approval';
      instructions?: string;
      mode: 'serial' | 'parallel';
      parallelPolicy?: 'all' | 'first';
      approvers: Approver[];
    }
  | { type: 'notification'; recipients: Recipient[]; title?: string; message?: string }
  | { type: 'form'; form: WorkflowForm }
);
