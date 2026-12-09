import { BadRequestException } from '@nestjs/common';

export type Entitlement = {
  id: string;
  application_id: string;
  name: string;
  application_name: string;
  privileged: boolean;
};

export type Campaign = {
  id: string;
  name: string;
  application_id: string | null;
  identity_type: string | null;
  membership_type: 'all' | 'role' | 'authorization';
  identity_ids: string[];
  role_ids: string[];
  authorization_ids: string[];
  reviewer_mode: string;
  due_at: Date;
  status: string;
};

export type Item = {
  id: string;
  campaign_id: string;
  identity_id: string;
  assignment_id: string;
  target_type: 'role' | 'authorization';
  target_id: string;
  reviewer_identity_id: string | null;
  reviewer_workgroup_id?: string | null;
  snapshot: any;
  decision: string | null;
  version: number;
};

export const assignmentTable = (type: string) =>
  type === 'role' ? 'role_assignments' : 'authorization_assignments';

export const assignmentField = (type: string) => (type === 'role' ? 'role_id' : 'authorization_id');

export const pageOffset = (value?: string) => {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000000)
    throw new BadRequestException('Invalid page offset');
  return n;
};

export function certificationCsvCell(value: unknown): string {
  let text =
    value == null
      ? ''
      : value instanceof Date
        ? value.toISOString()
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
