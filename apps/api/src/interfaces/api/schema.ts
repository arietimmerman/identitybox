import { API_SCHEMA_PROPERTIES } from '../../platform/validation/api-schema';
import { getMetadataStorage } from 'class-validator';

/** Browser/agent discovery uses native JSON types from the same DTOs validated on execution. */
export function dtoSchema(target: any): Record<string, any> {
  if (!target || target === Object) return { type: 'object', additionalProperties: true };
  if (target === Array) return { type: 'array', items: {} };
  const metadata = getMetadataStorage().getTargetValidationMetadatas(target, '', false, false);
  const properties: Record<string, any> = {};
  const required: string[] = [];
  const defaults = new target();
  for (const name of new Set(metadata.map((m) => m.propertyName))) {
    const rules = metadata.filter((m) => m.propertyName === name);
    const type = Reflect.getMetadata('design:type', target.prototype, name);
    const schema: Record<string, any> = {
      type:
        type === Boolean
          ? 'boolean'
          : type === Number
            ? 'number'
            : type === Array
              ? 'array'
              : type === Object
                ? 'object'
                : 'string',
    };
    if (
      rules.some(
        (r) => !r.each && ['isString', 'isUuid', 'isEmail', 'isISO8601'].includes(r.name ?? ''),
      )
    )
      schema.type = 'string';
    if (rules.some((r) => !r.each && r.name === 'isBoolean')) schema.type = 'boolean';
    if (rules.some((r) => !r.each && r.name === 'isInt')) schema.type = 'integer';
    if (rules.some((r) => r.name === 'isArray')) schema.type = 'array';
    if (rules.some((r) => !r.each && r.name === 'isObject')) schema.type = 'object';
    if (schema.type === 'array') schema.items = {};
    for (const rule of rules) {
      const value = rule.each && schema.items ? schema.items : schema;
      if (rule.name === 'isObject') value.type = 'object';
      if (rule.name === 'arrayMinSize') schema.minItems = rule.constraints[0];
      if (rule.name === 'arrayMaxSize') schema.maxItems = rule.constraints[0];
      if (rule.name === 'isString') value.type = 'string';
      if (rule.name === 'isUuid') value.type = 'string';
      if (rule.name === 'isIn') value.enum = rule.constraints[0];
      if (rule.name === 'isUuid') value.format = 'uuid';
      if (rule.name === 'min') value.minimum = rule.constraints[0];
      if (rule.name === 'max') value.maximum = rule.constraints[0];
      if (rule.name === 'minLength') value.minLength = rule.constraints[0];
      if (rule.name === 'maxLength') value.maxLength = rule.constraints[0];
    }
    Object.assign(schema, Reflect.getMetadata(API_SCHEMA_PROPERTIES, target)?.[name] ?? {});
    properties[name] = schema;
    if (defaults[name] !== undefined) schema.default = defaults[name];
    if (defaults[name] === undefined && !rules.some((r) => r.type === 'conditionalValidation'))
      required.push(name);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}
