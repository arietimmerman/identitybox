/** Browser-safe selection results. Identity and workgroup IDs occupy distinct namespaces. */
export type PrincipalOption = {
  id: string;
  displayName: string;
  email?: string | null;
  kind: 'identity' | 'workgroup';
};
export type NamedOption = { id: string; name: string };
