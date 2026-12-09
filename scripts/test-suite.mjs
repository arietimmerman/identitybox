import { spawn } from "node:child_process";

const full = process.argv.includes("--full");
const env = { ...process.env, IDENTITYBOX_TEST_FULL: full ? "1" : "0" };
if (full) {
  env.TEST_SCALE = "1";
} else {
  // Routine validation must never seed a large database or invoke live isolation.
  env.TEST_DATABASE_URL = "";
  env.TEST_ADMIN_DATABASE_URL = "";
  env.TEST_GVISOR = "";
  env.TEST_SCALE = "";
  console.log(
    "Quick tests: database, live gVisor and scale checks skipped. Use npm run test:full for extended coverage.",
  );
}
const started = performance.now();
const commands = [
  ["run", "test", "-w", "@identitybox/api"],
  ["run", "test", "-w", "@identitybox/transform-runner"],
  ["run", "test", "-w", "@identitybox/web"],
  ["run", "test:hosting"],
];
// Keep workspace output readable and bound API concurrency independently.
let failed = false;
for (const args of commands) {
  const code = await new Promise((resolve, reject) => {
    const child = spawn("npm", args, { env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
  if (code) failed = true;
}
const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(
  `${full ? "Full" : "Quick"} tests completed in ${seconds}s${failed ? " with failures" : ""}.`,
);
process.exitCode = failed ? 1 : 0;
if (!full && Number(seconds) > 60)
  console.warn(
    "Quick suite exceeded the 60s target; use focused tests while investigating slow checks.",
  );
