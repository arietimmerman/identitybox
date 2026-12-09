export type CorrelationRule =
  | {
      mode: 'attribute';
      accountPath: string[];
      identityPath: string[];
      ignoreCase: boolean;
    }
  | { mode: 'javascript'; identityPath: string[]; code: string };

export type CorrelationConfig =
  | { mode: 'disabled' }
  | CorrelationRule
  | { mode: 'rules'; rules: CorrelationRule[] };
