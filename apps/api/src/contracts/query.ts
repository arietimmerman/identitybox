/** Browser-safe report and identity-filter contracts. SQL metadata stays on the server. */
export type Filter =
  | { kind: 'all' | 'any' | 'not'; children: Filter[] }
  | { kind: 'condition'; field: string; op: string; value?: unknown }
  | {
      kind: 'relation';
      relation: string;
      mode: 'any' | 'none' | 'count';
      filter: Filter;
      op?: string;
      value?: number;
    };

export type Definition = {
  version: 1;
  dataset: string;
  filter: Filter;
  columns: string[];
  detail?: { path: string; filter: Filter };
  groups: string[];
  measures: { op: 'count' | 'distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: string }[];
  order: { field: string; direction: 'ASC' | 'DESC' }[];
};
