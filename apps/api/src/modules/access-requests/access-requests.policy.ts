import { BadRequestException } from '@nestjs/common';
import type { Filter } from '../reporting/query';
import { PolicyBody } from './access-requests.dto';

import type { WorkflowStep as Step } from '../../contracts/workflow';
import { validateForm, validateConditions } from './workflow-forms';
export type { Approver, Recipient, WorkflowStep as Step } from '../../contracts/workflow';

export type Delegation =
  | { type: 'owner' }
  | { type: 'manager'; depth: 'direct' | 'hierarchy' }
  | { type: 'attribute'; key: string }
  | { type: 'filter'; requesterFilter: Filter; recipientFilter: Filter };

export type AccessTarget = import('../../contracts/access-target').AccessTarget & {
  assignmentIds?: string[];
};

export function validatePolicy(body: PolicyBody): Delegation[] {
  if (!Array.isArray(body.delegation) || body.delegation.length > 10)
    throw new BadRequestException('Delegation must be a list');
  return body.delegation.map((rule) => {
    if (!rule || typeof rule !== 'object') throw new BadRequestException('Invalid delegation rule');
    if (rule.type === 'filter') {
      for (const filter of [rule.requesterFilter, rule.recipientFilter])
        if (!filter || typeof filter !== 'object' || JSON.stringify(filter).length > 16000)
          throw new BadRequestException(
            'Supply requester and recipient identity conditions (maximum 16 KB each)',
          );
      return {
        type: 'filter',
        requesterFilter: rule.requesterFilter,
        recipientFilter: rule.recipientFilter,
      };
    }
    if (rule.type === 'owner') return { type: 'owner' };
    if (rule.type === 'manager' && ['direct', 'hierarchy'].includes(rule.depth)) return rule;
    if (
      rule.type === 'attribute' &&
      typeof rule.key === 'string' &&
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(rule.key)
    )
      return rule;
    throw new BadRequestException(
      'Delegation must use manager direct/hierarchy, a matching attribute, or identity conditions',
    );
  });
}

export function validateStep(step: Step): Step {
  if (!step || typeof step !== 'object') throw new BadRequestException('Invalid workflow step');
  if (step.type === 'form') {
    validateForm(step.form);
    return step;
  }
  if (step.type === 'approval') {
    if (
      step.instructions !== undefined &&
      (typeof step.instructions !== 'string' || step.instructions.length > 2000)
    )
      throw new BadRequestException('Approval instructions must be text up to 2000 characters');
    if (
      !['serial', 'parallel'].includes(step.mode) ||
      !Array.isArray(step.approvers) ||
      !step.approvers.length ||
      step.approvers.length > 20
    )
      throw new BadRequestException(
        'Approval steps require serial or parallel mode and at least one approver',
      );
    if (step.mode === 'parallel' && !['all', 'first'].includes(String(step.parallelPolicy)))
      throw new BadRequestException('Parallel steps require all or first response policy');
    for (const approver of step.approvers)
      if (
        !approver ||
        !['subjectOwner', 'manager', 'targetOwner', 'identity', 'workgroup'].includes(
          approver.type,
        ) ||
        (approver.type === 'identity' && !isUuid(approver.identityId)) ||
        (approver.type === 'workgroup' && !isUuid(approver.workgroupId))
      )
        throw new BadRequestException('Invalid approval recipient');
    return step;
  }
  if (step.type === 'notification') {
    if (!Array.isArray(step.recipients) || !step.recipients.length || step.recipients.length > 20)
      throw new BadRequestException('Notification steps require at least one recipient');
    for (const recipient of step.recipients)
      if (
        !recipient ||
        !['requester', 'subject', 'approvers', 'identity', 'workgroup'].includes(recipient.type) ||
        (recipient.type === 'identity' && !isUuid(recipient.identityId)) ||
        (recipient.type === 'workgroup' && !isUuid(recipient.workgroupId))
      )
        throw new BadRequestException('Invalid notification recipient');
    if ((step.title && step.title.length > 200) || (step.message && step.message.length > 2000))
      throw new BadRequestException('Notification text is too long');
    return step;
  }
  throw new BadRequestException('Unsupported workflow step type');
}

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[4][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

export const validSteps = (steps: Step[], requireApproval = true) => {
  if (!Array.isArray(steps) || steps.length < (requireApproval ? 2 : 1) || steps.length > 30)
    throw new BadRequestException('Use between 2 and 30 steps');
  const checked = steps.map(validateStep);
  validateConditions(checked);
  if (
    (requireApproval && !checked.some((step) => step.type === 'approval' && !step.when)) ||
    !checked.some((step) => step.type === 'notification')
  )
    throw new BadRequestException(
      'A workflow needs at least one unconditional approval and one notification step',
    );
  return checked;
};
