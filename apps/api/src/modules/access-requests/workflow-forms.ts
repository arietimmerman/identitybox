import {
  workflowVariables,
  stepTemplates,
  renderWorkflowText,
  resolvedWorkflowForm,
  variableValues,
} from '../../contracts/workflow-variables';
import { BadRequestException } from '@nestjs/common';
import type {
  WorkflowForm,
  WorkflowStep,
  FormAnswers,
  FormResponses,
} from '../../contracts/workflow';
const key = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(v) &&
  !['constructor', 'prototype', '__proto__'].includes(v);
const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
export function validateForm(form: WorkflowForm) {
  if (
    !form ||
    !key(form.key) ||
    !text(form.title, 120) ||
    (form.description !== undefined &&
      (typeof form.description !== 'string' || form.description.length > 2000)) ||
    !Array.isArray(form.fields) ||
    !form.fields.length ||
    form.fields.length > 30
  )
    throw new BadRequestException('A form needs a unique key, title and 1–30 fields');
  const keys = new Set<string>();
  for (const field of form.fields) {
    if (
      !field ||
      !key(field.key) ||
      keys.has(field.key) ||
      !text(field.label, 120) ||
      !['text', 'textarea', 'number', 'date', 'select', 'checkbox'].includes(field.type) ||
      (field.required !== undefined && typeof field.required !== 'boolean') ||
      (field.help !== undefined && (typeof field.help !== 'string' || field.help.length > 500))
    )
      throw new BadRequestException('Invalid or duplicate form field');
    keys.add(field.key);
    if (
      field.type === 'select' &&
      (!Array.isArray(field.options) ||
        !field.options.length ||
        field.options.length > 50 ||
        field.options.some((v) => !text(v, 120)) ||
        new Set(field.options).size !== field.options.length)
    )
      throw new BadRequestException('Choice fields need 1–50 unique options');
  }
}
export function validateAnswers(form: WorkflowForm, input: FormAnswers): FormAnswers {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    JSON.stringify(input).length > 64000
  )
    throw new BadRequestException('Invalid form answers (maximum 64 KB)');
  if (Object.keys(input).some((k) => !form.fields.some((f) => f.key === k)))
    throw new BadRequestException('Unknown form field');
  const answers: FormAnswers = {};
  for (const field of form.fields) {
    const value = Object.hasOwn(input, field.key) ? input[field.key] : undefined;
    if (value === undefined || value === '' || (typeof value === 'string' && !value.trim())) {
      if (field.required) throw new BadRequestException(`${field.label} is required`);
      continue;
    }
    const valid =
      field.type === 'checkbox'
        ? typeof value === 'boolean'
        : field.type === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : typeof value === 'string' &&
            value.length <= (field.type === 'textarea' ? 4000 : 500) &&
            (field.type !== 'select' || field.options!.includes(value)) &&
            (field.type !== 'date' ||
              (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
                !Number.isNaN(Date.parse(value)) &&
                new Date(value).toISOString().slice(0, 10) === value));
    if (!valid) throw new BadRequestException(`Invalid answer for ${field.label}`);
    answers[field.key] = value;
  }
  return answers;
}
export function validateConditions(steps: WorkflowStep[]) {
  const forms = new Map<string, WorkflowForm>();
  for (const [index, step] of steps.entries()) {
    const available = new Set(workflowVariables(steps, index).map((v) => v.path));
    for (const template of stepTemplates(step)) {
      if (typeof template !== 'string')
        throw new BadRequestException('Workflow text must be a string');
      const remainder = template.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_match, path: string) => {
        if (!available.has(path.trim()))
          throw new BadRequestException(
            `Step ${index + 1}: unknown or later form variable ${path.trim()}`,
          );
        return '';
      });
      if (remainder.includes('{{') || remainder.includes('}}'))
        throw new BadRequestException(
          `Step ${index + 1}: use {{forms.formKey.fieldKey}} for variables`,
        );
    }
    if (step.when !== undefined) {
      const c = step.when;
      const field = c && forms.get(c.form)?.fields.find((f) => f.key === c.field);
      if (!c || !field || !['equals', 'notEquals'].includes(c.operator))
        throw new BadRequestException('Conditions must reference a field from an earlier form');
      validateAnswers(
        { key: 'condition', title: 'Condition', fields: [{ ...field, required: true }] },
        { [c.field]: c.value },
      );
    }
    if (step.type === 'form') {
      if (forms.has(step.form.key))
        throw new BadRequestException('Form keys must be unique in a workflow');
      forms.set(step.form.key, step.form);
    }
  }
}
export function shouldRun(step: WorkflowStep, responses: FormResponses) {
  if (!step.when) return true;
  const c = step.when;
  const answers = responses[c.form]?.answers;
  if (!answers || !Object.hasOwn(answers, c.field)) return false;
  return c.operator === 'equals' ? answers[c.field] === c.value : answers[c.field] !== c.value;
}
export function simulateWorkflow(steps: WorkflowStep[], inputs: Record<string, FormAnswers>) {
  const responses: FormResponses = {};
  const trace: {
    index: number;
    type: string;
    status: string;
    title?: string;
    message?: string;
    instructions?: string;
    form?: WorkflowForm;
  }[] = [];
  for (const [index, step] of steps.entries()) {
    if (!shouldRun(step, responses)) {
      trace.push({ index, type: step.type, status: 'skipped' });
      continue;
    }
    if (step.type === 'form') {
      if (!Object.hasOwn(inputs, step.form.key)) {
        trace.push({
          index,
          type: step.type,
          status: 'awaiting form',
          form: resolvedWorkflowForm(step.form, responses),
        });
        return { trace, complete: false, variables: variableValues(responses) };
      }
      responses[step.form.key] = {
        answers: validateAnswers(step.form, inputs[step.form.key]),
        submittedAt: '',
        submittedBy: 'simulation',
      };
    }
    trace.push({
      index,
      type: step.type,
      status: step.type === 'approval' ? 'approval required' : 'completed',
      ...(step.type === 'notification'
        ? {
            title: renderWorkflowText(step.title || 'Access request update', responses, 200),
            message: renderWorkflowText(step.message ?? '', responses),
          }
        : step.type === 'approval'
          ? { instructions: renderWorkflowText(step.instructions ?? '', responses) }
          : { form: resolvedWorkflowForm(step.form, responses) }),
    });
  }
  return { trace, complete: true, variables: variableValues(responses) };
}
