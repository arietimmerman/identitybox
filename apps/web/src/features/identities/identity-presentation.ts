export type AttributeDefinition = {
  key: string;
  displayName: string;
  hidden?: boolean;
  section?: string | null;
};

export function groupIdentityAttributes(
  attributes: Record<string, unknown>,
  definitions: AttributeDefinition[],
) {
  const groups = new Map<string, { key: string; label: string; value: unknown }[]>();
  const byKey = new Map(definitions.map((item) => [item.key, item]));
  for (const key of new Set([...byKey.keys(), ...Object.keys(attributes)])) {
    const definition = byKey.get(key);
    if (definition?.hidden) continue;
    const name = definition?.section?.trim() || 'General';
    const fields = groups.get(name) ?? [];
    fields.push({
      key,
      label:
        definition?.displayName ||
        key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
      value: attributes[key],
    });
    groups.set(name, fields);
  }
  return [...groups]
    .sort(([a], [b]) =>
      a === b ? 0 : a === 'General' ? -1 : b === 'General' ? 1 : a.localeCompare(b),
    )
    .map(([name, fields]) => ({
      name,
      fields: fields.sort((a, b) => a.label.localeCompare(b.label)),
    }));
}
