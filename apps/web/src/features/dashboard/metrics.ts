export type GovernanceMetrics = {
  demoScenario?: boolean;
  uncorrelatedAccounts: number;
  totalAccounts: number;
  observedMemberships: number;
  roleExplained: number;
  directOnly: number;
  unexplained: number;
  uncorrelatedMemberships: number;
  desiredTargets?: number;
  desiredObserved?: number;
  roleDesired: number;
  roleDesiredNotObserved: number;
};
export type MetricSnapshot = { capturedAt: string; metrics: GovernanceMetrics };
export type GovernanceSummary = {
  latest: MetricSnapshot | null;
  baseline: MetricSnapshot | null;
  history: MetricSnapshot[];
  collection: {
    nextAttemptAt: string | null;
    lastSuccessAt: string | null;
    lastError: string | null;
  } | null;
};
export function coverage(metrics: GovernanceMetrics) {
  return metrics.observedMemberships
    ? ((metrics.roleExplained + metrics.directOnly) / metrics.observedMemberships) * 100
    : null;
}

export function fulfillmentCoverage(metrics: GovernanceMetrics) {
  return metrics.desiredTargets && metrics.desiredObserved != null
    ? (metrics.desiredObserved / metrics.desiredTargets) * 100
    : null;
}
