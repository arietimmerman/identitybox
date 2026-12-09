# Contributing to Limosa Identitybox

The project is licensed under AGPL-3.0-only; see [LICENSE.md](LICENSE.md).
Contributions must be compatible with this license. No copyright assignment or
commercial relicensing permission is implied by submitting a contribution.
Any separate contributor agreement must be agreed explicitly before acceptance.

Start with `README.md`, `docs/product.md` and `docs/README.md`. `AGENTS.md` files
contain public engineering conventions and verification requirements, not private
operator notes. Use Node 22+, `npm run setup:agent`, then the documented local
services. Preserve tenant isolation, server-side authorization, audit attribution
and the gVisor boundary.

Keep changes focused and include relevant documentation. Customer-visible changes
need an authored release note under `marketing/releases/`. Run the root build and
appropriate tests; run `npm test` before routine pushes (target: under one minute). Reserve
`npm run test:full` for exceptional database/security/broad regression checks. Report
missing PostgreSQL/gVisor prerequisites and skipped tests explicitly. Browser
appearance and live integration checks are separate from unit tests.

Use synthetic fixtures and `example.com`/`.test` addresses. Do not commit local
`.env` files, cloud state, database exports, logs, private notes or credentials.
Preserve third-party copyright notices even where they include author names.
Choose a GitHub noreply email for commits if you do not want your personal email
published. Do not rewrite another contributor's attribution without authorization.

Report vulnerabilities through `SECURITY.md`, not a public issue.
