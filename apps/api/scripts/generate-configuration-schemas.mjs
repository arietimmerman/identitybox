import ts from 'typescript';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sources = {
  'modules/applications/connectors/definitions/csv/configuration.ts': ['CsvConfig'],
  'modules/applications/connectors/definitions/entra/configuration.ts': ['EntraConfig'],
  'modules/applications/connectors/remote-config.ts': ['ScimConfig', 'WebServicesConfig'],
  'modules/applications/connectors/definitions/types.ts': ['SettingsConfig'],
  'modules/applications/correlation.types.ts': ['CorrelationConfig'],
  'modules/applications/authoritative-source.types.ts': ['AuthoritativeSourceConfig'],
  'contracts/application-object-types.ts': ['ApplicationObjectTypes'],
  'contracts/provisioning-policies.ts': ['PolicyConfiguration'],
  'contracts/account-schema.ts': ['AccountSchema'],
  'platform/transforms/core.ts': ['AttributeMapping', 'RefreshRule'],
};
const paths = Object.keys(sources).map((p) => resolve(root, 'src', p));
const program = ts.createProgram(paths, {
  strict: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  skipLibCheck: true,
});
const checker = program.getTypeChecker();
function document(type) {
  const defs = {},
    seen = new Map();
  function schema(t) {
    if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
    if (t.flags & ts.TypeFlags.Never) return false;
    if (t.flags & ts.TypeFlags.Null) return { type: 'null' };
    if (t.isStringLiteral() || t.isNumberLiteral()) return { const: t.value };
    if (t.flags & ts.TypeFlags.BooleanLiteral) return { const: t.intrinsicName === 'true' };
    if (t.flags & ts.TypeFlags.StringLike) return { type: 'string' };
    if (t.flags & ts.TypeFlags.NumberLike) return { type: 'number' };
    if (t.flags & ts.TypeFlags.BooleanLike) return { type: 'boolean' };
    if (t.isUnion()) {
      const types = t.types.filter((v) => !(v.flags & ts.TypeFlags.Undefined));
      return types.length === 1 ? schema(types[0]) : { anyOf: types.map(schema) };
    }
    if (checker.isArrayType(t))
      return { type: 'array', items: schema(checker.getTypeArguments(t)[0]) };
    if (!(t.flags & ts.TypeFlags.Object) && !t.isIntersection())
      throw new Error('Unsupported schema type ' + checker.typeToString(t));
    if (seen.has(t)) return { $ref: '#/$defs/' + seen.get(t) };
    const key = 'type' + seen.size;
    seen.set(t, key);
    defs[key] = {};
    const properties = {},
      required = [];
    for (const prop of checker.getPropertiesOfType(t)) {
      const declaration = prop.valueDeclaration ?? prop.declarations?.[0];
      properties[prop.name] = schema(
        declaration
          ? checker.getTypeOfSymbolAtLocation(prop, declaration)
          : checker.getTypeOfSymbol(prop),
      );
      if (!(prop.flags & ts.SymbolFlags.Optional)) required.push(prop.name);
    }
    const index = checker.getIndexTypeOfType(t, ts.IndexKind.String);
    defs[key] = {
      type: 'object',
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: index ? schema(index) : false,
    };
    return { $ref: '#/$defs/' + key };
  }
  const shape = schema(type);
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...shape, $defs: defs };
}
const schemas = {};
for (const [file, names] of Object.entries(sources)) {
  const source = program.getSourceFile(resolve(root, 'src', file));
  const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source));
  for (const name of names) {
    const symbol = exports.find((s) => s.name === name);
    if (!symbol) throw new Error('Missing exported configuration type ' + name);
    schemas[name] = document(checker.getDeclaredTypeOfSymbol(symbol));
  }
}
const output = resolve(root, 'src/contracts/configuration-schemas.generated.ts');
const code = await format(
  '// Generated from TypeScript configuration contracts. Run npm run schemas:generate -w @identitybox/api.\nexport const configurationSchemas: Record<string, Record<string, unknown>> = ' +
    JSON.stringify(schemas) +
    ';\n',
  { parser: 'typescript', singleQuote: true, printWidth: 100 },
);
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== code)
    throw new Error('Configuration schemas are stale; run schemas:generate');
} else if (!existsSync(output) || readFileSync(output, 'utf8') !== code)
  writeFileSync(output, code);
