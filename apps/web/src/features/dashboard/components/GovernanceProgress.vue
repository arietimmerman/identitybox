<script setup lang="ts">
import { computed } from 'vue';
import { coverage, fulfillmentCoverage, type GovernanceSummary } from '../metrics';
const props = defineProps<{ summary: GovernanceSummary; asOf: string }>();
const latest = computed(() => props.summary.latest);
const baseline = computed(() => props.summary.baseline);
const comparable = computed(
  () => latest.value && baseline.value && latest.value.capturedAt !== baseline.value.capturedAt,
);
const difference = computed(() =>
  comparable.value
    ? latest.value!.metrics.uncorrelatedAccounts - baseline.value!.metrics.uncorrelatedAccounts
    : null,
);
const percentage = computed(() => (latest.value ? coverage(latest.value.metrics) : null));
const coverageDifference = computed(() => {
  const before = baseline.value && coverage(baseline.value.metrics);
  return comparable.value && before != null && percentage.value != null
    ? percentage.value - before
    : null;
});
const stale = computed(
  () => latest.value && Date.parse(props.asOf) - Date.parse(latest.value.capturedAt) > 2 * 3600000,
);
const n = (value: number) => value.toLocaleString();
const date = (value: string) => new Date(value).toLocaleString();
const maxAccounts = computed(() =>
  Math.max(1, ...props.summary.history.map((s) => s.metrics.uncorrelatedAccounts)),
);
</script>
<template>
  <section class="mb-4">
    <div class="d-flex flex-wrap justify-content-between gap-2 mb-2">
      <h2 class="fs-5 mb-0">Governance progress</h2>
      <a href="#tasks" class="small">Metric collection in Tasks</a>
    </div>
    <p class="small text-body-secondary">
      Lower uncorrelated-account counts and higher assignment coverage indicate progress. Collected
      hourly in the background.
    </p>
    <p v-if="summary.collection?.lastError" class="alert alert-warning small" role="status">
      {{ summary.collection.lastError }}
    </p>
    <p v-if="!latest" class="card p-3 text-body-secondary">
      Waiting for the first metric collection. Start or inspect collection in Tasks. Historical
      values will appear as snapshots are collected.
    </p>
    <template v-else>
      <p class="small text-body-secondary">
        Measured {{ date(latest.capturedAt)
        }}<span v-if="stale" class="text-warning-emphasis">
          · More than two hours old; check the background worker in Tasks.</span
        >
      </p>
      <div class="row g-3">
        <div class="col-12 col-xl-4">
          <section class="card h-100 p-3">
            <h3 class="fs-6">Uncorrelated accounts</h3>
            <strong class="fs-2">{{ n(latest.metrics.uncorrelatedAccounts) }}</strong>
            <p class="small text-body-secondary">
              of {{ n(latest.metrics.totalAccounts) }} accounts, excluding deleted accounts
            </p>
            <p
              v-if="difference !== null"
              class="small"
              :class="
                difference < 0
                  ? 'text-success'
                  : difference > 0
                    ? 'text-warning-emphasis'
                    : 'text-body-secondary'
              "
            >
              {{ difference < 0 ? '↓' : difference > 0 ? '↑' : '—' }} {{ n(Math.abs(difference)) }}
              {{
                difference < 0
                  ? 'fewer — improving'
                  : difference > 0
                    ? 'more — needs attention'
                    : 'change'
              }}
              since {{ date(baseline!.capturedAt) }}
            </p>
            <p v-else class="small text-body-secondary">
              A second collection is needed to show change.
            </p>
            <div
              v-if="summary.history.length > 1"
              class="d-flex align-items-end gap-1 mt-2 mb-2"
              style="height: 72px"
              role="img"
              aria-label="Uncorrelated accounts over time; exact values are in Snapshot history below"
            >
              <div
                v-for="point in summary.history"
                :key="point.capturedAt"
                class="bg-primary rounded-top flex-grow-1"
                :style="{
                  height: `${Math.max(2, (point.metrics.uncorrelatedAccounts / maxAccounts) * 100)}%`,
                }"
                :title="`${date(point.capturedAt)}: ${n(point.metrics.uncorrelatedAccounts)} uncorrelated accounts`"
              ></div>
            </div>
            <p class="small text-body-secondary">
              Includes disabled, service and shared accounts. A decrease can result from correlation
              or removal; it does not by itself prove better matching.
            </p>
            <a href="#accounts?correlation=unlinked" class="small mt-auto"
              >Inspect uncorrelated accounts</a
            >
          </section>
        </div>
        <div class="col-12 col-xl-4">
          <section class="card h-100 p-3">
            <h3 class="fs-6">Observed access explained by assignments</h3>
            <strong class="fs-2">{{
              percentage === null ? 'No observed access' : `${percentage.toFixed(1)}%`
            }}</strong>
            <p class="small text-body-secondary">
              {{ n(latest.metrics.roleExplained + latest.metrics.directOnly) }} of
              {{ n(latest.metrics.observedMemberships) }} observed account–entitlement memberships
            </p>
            <p
              v-if="coverageDifference !== null"
              class="small"
              :class="
                coverageDifference > 0
                  ? 'text-success'
                  : coverageDifference < 0
                    ? 'text-warning-emphasis'
                    : 'text-body-secondary'
              "
            >
              {{ coverageDifference > 0 ? '↑' : coverageDifference < 0 ? '↓' : '—' }}
              {{ Math.abs(coverageDifference).toFixed(1) }} percentage points
              {{
                coverageDifference > 0
                  ? 'higher — improving'
                  : coverageDifference < 0
                    ? 'lower'
                    : 'change'
              }}
              since {{ date(baseline!.capturedAt) }}
            </p>
            <div
              v-if="percentage !== null"
              class="progress mb-3"
              role="progressbar"
              aria-label="Observed access explained by assignments"
              :aria-valuenow="percentage"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <div class="progress-bar bg-success" :style="{ width: `${percentage}%` }"></div>
            </div>
            <dl class="row small mb-2">
              <dt class="col-8 fw-normal">Explained by roles</dt>
              <dd class="col-4 text-end">{{ n(latest.metrics.roleExplained) }}</dd>
              <dt class="col-8 fw-normal">Direct entitlement assignments only</dt>
              <dd class="col-4 text-end">{{ n(latest.metrics.directOnly) }}</dd>
              <dt class="col-8 fw-normal">No matching assignment</dt>
              <dd class="col-4 text-end">{{ n(latest.metrics.unexplained) }}</dd>
              <dt class="col-8 fw-normal">Account has no identity link</dt>
              <dd class="col-4 text-end">{{ n(latest.metrics.uncorrelatedMemberships) }}</dd>
            </dl>
            <p class="small text-body-secondary">
              Valid role and direct entitlement assignments both explain observed access. Each
              account–entitlement membership counts once, including when both assignment types
              match.
            </p>
            <a href="#fulfillment-admin" class="small mt-auto">Review access assignments</a>
          </section>
        </div>
        <div class="col-12 col-xl-4">
          <section class="card h-100 p-3">
            <h3 class="fs-6">Desired access observed</h3>
            <template
              v-if="latest.metrics.desiredTargets != null && latest.metrics.desiredObserved != null"
            >
              <strong class="fs-2">{{
                fulfillmentCoverage(latest.metrics) === null
                  ? 'No desired access'
                  : `${fulfillmentCoverage(latest.metrics)!.toFixed(1)}%`
              }}</strong>
              <p class="small text-body-secondary">
                {{ n(latest.metrics.desiredObserved) }} of
                {{ n(latest.metrics.desiredTargets) }} desired entitlement targets observed
              </p>
              <p
                v-if="
                  comparable &&
                  baseline &&
                  fulfillmentCoverage(baseline.metrics) !== null &&
                  fulfillmentCoverage(latest.metrics) !== null
                "
                class="small"
                :class="
                  fulfillmentCoverage(latest.metrics)! > fulfillmentCoverage(baseline.metrics)!
                    ? 'text-success'
                    : 'text-body-secondary'
                "
              >
                {{
                  (
                    fulfillmentCoverage(latest.metrics)! - fulfillmentCoverage(baseline.metrics)!
                  ).toFixed(1)
                }}
                percentage points change since {{ date(baseline.capturedAt) }}
              </p>
              <div
                v-if="fulfillmentCoverage(latest.metrics) !== null"
                class="progress mb-3"
                role="progressbar"
                aria-label="Desired access observed"
                :aria-valuenow="fulfillmentCoverage(latest.metrics)!"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div
                  class="progress-bar bg-success"
                  :style="{ width: `${fulfillmentCoverage(latest.metrics)}%` }"
                ></div>
              </div>
              <dl class="row small">
                <dt class="col-8 fw-normal">Observed on active accounts</dt>
                <dd class="col-4 text-end">{{ n(latest.metrics.desiredObserved) }}</dd>
                <dt class="col-8 fw-normal">Not observed on active accounts</dt>
                <dd class="col-4 text-end">
                  {{ n(latest.metrics.desiredTargets - latest.metrics.desiredObserved) }}
                </dd>
              </dl>
            </template>
            <p v-else class="text-body-secondary">Available after the next metric collection.</p>
            <p class="small text-body-secondary">
              Role and direct assignments combined, counted once per identity, entitlement and
              account type. Matching access observed on active accounts is evidence of fulfillment;
              source freshness and the provisioning action remain separate.
            </p>
            <a href="#fulfillment-admin" class="small mt-auto">Inspect access fulfillment</a>
          </section>
        </div>
      </div>
      <details class="small text-body-secondary mt-3">
        <summary>Snapshot history and metric definitions</summary>
        <p class="mt-2">
          Assignment coverage compares memberships observed on active accounts with valid role or
          direct entitlement assignments. Role matching includes identity-type eligibility, nested
          roles and provisioning account types. Each account–entitlement pair is counted once even
          when multiple assignments explain it. The breakdown attributes overlapping matches to
          roles; direct entitlement assignments only includes matches not already explained by
          roles.
        </p>
        <p>
          Higher coverage means more observed access matches assigned desired state; it is not a
          recommendation to grant broader access. Source freshness still matters. Historical
          snapshots are not backfilled, except for explicitly labeled demo scenarios. The chart
          shows the latest available sample per UTC day; gaps are not zero counts. Comparisons use
          the sample nearest the period start, or the first available sample, with its exact date
          shown.
        </p>
        <div class="table-responsive">
          <table class="table table-sm">
            <caption>
              Latest collected sample per UTC day
            </caption>
            <thead>
              <tr>
                <th>Measured</th>
                <th>Uncorrelated accounts</th>
                <th>Assignment-explained memberships</th>
                <th>Assignment coverage</th>
                <th>Desired access observed</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="point in summary.history" :key="point.capturedAt">
                <td>
                  {{ date(point.capturedAt) }}
                  <span v-if="point.metrics.demoScenario" class="badge text-bg-light ms-1"
                    >Demo scenario</span
                  >
                </td>
                <td>{{ n(point.metrics.uncorrelatedAccounts) }}</td>
                <td>
                  {{ n(point.metrics.roleExplained + point.metrics.directOnly) }} /
                  {{ n(point.metrics.observedMemberships) }}
                </td>
                <td>
                  {{
                    coverage(point.metrics) === null
                      ? 'Not applicable'
                      : `${coverage(point.metrics)!.toFixed(1)}%`
                  }}
                </td>
                <td>
                  {{
                    fulfillmentCoverage(point.metrics) === null
                      ? point.metrics.desiredTargets === 0
                        ? 'No desired access'
                        : 'Not available'
                      : `${fulfillmentCoverage(point.metrics)!.toFixed(1)}%`
                  }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </template>
  </section>
</template>
