/** Additional nested schema information for DTO properties validated by domain code. */
export const API_SCHEMA_PROPERTIES = 'api:schema-properties';
export function ApiSchema(properties: Record<string, unknown>): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(
      API_SCHEMA_PROPERTIES,
      {
        ...Reflect.getMetadata(API_SCHEMA_PROPERTIES, target),
        ...properties,
      },
      target,
    );
  };
}
