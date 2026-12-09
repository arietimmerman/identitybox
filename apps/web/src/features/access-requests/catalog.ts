export type CatalogTarget = {
  targetType: 'role' | 'authorization';
  targetId: string;
  name: string;
  description: string | null;
  application: string | null;
  workflowId: string;
};
export function targetKey(target: CatalogTarget) {
  return `${target.targetType}:${target.targetId}`;
}
