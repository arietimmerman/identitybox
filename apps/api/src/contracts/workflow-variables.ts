import type { FormResponses, WorkflowForm, WorkflowStep } from './workflow';
export type WorkflowVariable = { path: string; label: string; type: string };
export function workflowVariables(
  steps: WorkflowStep[],
  before = steps.length,
): WorkflowVariable[] {
  return steps.slice(0, before).flatMap((step) =>
    step.type === 'form'
      ? step.form.fields.map((field) => ({
          path: `forms.${step.form.key}.${field.key}`,
          label: `${step.form.title} · ${field.label}`,
          type: field.type,
        }))
      : [],
  );
}
export function variableValues(
  responses: FormResponses,
): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {};
  for (const [form, response] of Object.entries(responses))
    for (const [field, value] of Object.entries(response.answers))
      values[`forms.${form}.${field}`] = value;
  return values;
}
/** Literal interpolation only. Inserted answers are never parsed again or executed. */
export function renderWorkflowText(
  template: string,
  responses: FormResponses,
  limit = 8000,
): string {
  const values = variableValues(responses);
  let result = '',
    end = 0;
  for (const match of template.matchAll(
    /\{\{\s*(forms\.[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*)\s*\}\}/g,
  )) {
    result += template.slice(end, match.index).slice(0, Math.max(0, limit - result.length));
    const value = Object.hasOwn(values, match[1]) ? values[match[1]] : '';
    const rendered = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
    result += rendered.slice(0, Math.max(0, limit - result.length));
    end = match.index! + match[0].length;
    if (result.length >= limit) return result;
  }
  return result + template.slice(end).slice(0, Math.max(0, limit - result.length));
}
export function resolvedWorkflowForm(form: WorkflowForm, responses: FormResponses): WorkflowForm {
  return {
    ...form,
    title: renderWorkflowText(form.title, responses, 200),
    description: renderWorkflowText(form.description ?? '', responses),
    fields: form.fields.map((field) => ({
      ...field,
      label: renderWorkflowText(field.label, responses, 500),
      help: renderWorkflowText(field.help ?? '', responses, 2000),
    })),
  };
}
export function stepTemplates(step: WorkflowStep): string[] {
  if (step.type === 'notification') return [step.title ?? '', step.message ?? ''];
  if (step.type === 'approval') return [step.instructions ?? ''];
  return [
    step.form.title,
    step.form.description ?? '',
    ...step.form.fields.flatMap((f) => [f.label, f.help ?? '']),
  ];
}
