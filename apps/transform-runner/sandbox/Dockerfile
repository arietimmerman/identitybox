FROM node:24-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53
WORKDIR /sandbox
COPY apps/api/src/platform/transforms/core.ts ./core.ts
COPY apps/transform-runner/sandbox/execute.mjs ./execute.mjs
RUN node --input-type=module -e "import('./core.ts').then(({builtin}) => { if (builtin(' X ', {op:'trim'}, {}) !== 'X') throw new Error('Invalid transform runtime'); })"
USER 65534:65534
ENTRYPOINT ["node", "--max-old-space-size=64", "--disable-proto=throw", "/sandbox/execute.mjs"]
