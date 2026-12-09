// Missing state means the original two-container layout, never an implicit conversion.
export function runtimeMode(value = "separate") {
  if (!["compact", "separate"].includes(value))
    throw new Error("Runtime mode must be compact or separate");
  return value;
}
export function runtimeContainers(state) {
  return runtimeMode(state.runtimeMode) === "compact"
    ? [{ kind: "compact", entry: "compact", env: "worker" }]
    : [
        { kind: "api", entry: "main", env: "api" },
        { kind: "worker", entry: "worker", env: "worker" },
      ];
}
export function workerKind(state) {
  return runtimeMode(state.runtimeMode) === "compact" ? "compact" : "worker";
}
