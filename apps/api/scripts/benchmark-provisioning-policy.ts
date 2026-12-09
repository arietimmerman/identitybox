import { performance } from 'node:perf_hooks';
import {
  compilePolicies,
  emptyPolicyConfiguration,
  PolicyConfiguration,
} from '../src/contracts/provisioning-policies';
import { validatePolicyConfiguration } from '../src/modules/provisioning/provisioning.policy';
function median(work: () => unknown) {
  work();
  const samples = Array.from({ length: 5 }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return samples.sort((a, b) => a - b)[2];
}
for (const count of [1, 64, 256]) {
  const config: PolicyConfiguration = {
    ...emptyPolicyConfiguration(),
    accountPolicies: Array.from({ length: count }, (_, i) => ({
      accountType: `account${i}`,
      enabled: false,
    })),
    lifecyclePolicies: Array.from({ length: count }, (_, i) => ({
      identityType: 'human',
      accountType: `account${i}`,
      enabled: false,
      rules: Array.from({ length: 500 }, (_, j) => ({
        fromStatus: `from${j}`,
        toStatus: 'end',
        action: 'disable' as const,
      })),
    })),
  };
  const resolver = compilePolicies(config);
  console.log(
    JSON.stringify({
      scopes: count,
      rulesPerScope: 500,
      validationMs: median(() => validatePolicyConfiguration(config)),
      compileMs: median(() => compilePolicies(config)),
      lookup100000Ms: median(() => {
        for (let n = 0; n < 100000; n++) resolver.account(`account${n % count}`);
      }),
    }),
  );
}
