# Preparing the public source repository

This is a source-publication preparation, not authorization to publish, deploy,
relicense existing contributions or distribute binary images.

## Review outcome (2026-11-12)

Gitleaks 8.30.1 found no credentials in the initial public-file candidate or the
42 reachable commits scanned with `--all --full-history`. Automated scans cannot
prove that all secrets or personal data are absent. Review new changes before
publication and rotate any credentials discovered later.

Production host/IP/resource identifiers and operator-specific notes were removed
from current documentation. Previous production context is retained only in the
ignored `.local/publication/` directory. Provisioning now requires explicit DNS
configuration. Deployment and automated marketing workflows are opt-in.

The original Git history still contains historical infrastructure details and
author/committer metadata. **Do not simply make the existing repository public.**
Keep it private and publish a reviewed source snapshot as a fresh repository,
unless its entire history is separately sanitized and reviewed. No history has
been rewritten. Preserve third-party legal attribution even in a fresh export.

## Reproduce the review export

Install Gitleaks from its official releases, verify its published checksum, and
run from the repository:

```sh
python3 scripts/release/prepare-publication.py \
  --output /tmp/limosa-public-review \
  --gitleaks /path/to/gitleaks
```

The output must not already exist. Only `source/` is the public candidate; the
manifest, redacted scan reports and status are private review material. Ignored
files and Git history are excluded. Tracked and untracked nonignored source files
are included, so inspect the manifest before publication. Unsafe paths and
symlinks are rejected. Scanner findings or errors fail the command. A review
export containing the license proposal is explicitly **not publication-ready**.

Never zip the working directory: it contains local configuration and may contain
credentials, private deployment state, databases and generated reports. Do not
copy `.local/`, `.env`, local notes or scan reports into the public repository.

## Required before public release

- The copyright holder and commercial licensing contact is **a11n B.V.**
  AGPL-3.0-only has been approved and applied to `LICENSE.md`, workspace package
  metadata and the README. Confirm ownership of code and brand assets.
  See [licensing choices](licensing/README.md). Agree contributor terms before
  accepting contributions if commercial dual licensing is intended.
- Rerun the export without `--allow-license-proposal`, inspect its source and
  manifest, and run the documented build/tests in the exported source.
- Review screenshots and fixtures visually for personal/customer information.
  Synthetic John Doe examples are intentional; real tenant data is not allowed.
- Enable GitHub private vulnerability reporting and verify the reporting path
  in `SECURITY.md`. Configure branch protections and read-only default workflow
  permissions. Leave deployment/marketing automation disabled unless intended.
- Review GitHub issues, pull requests, discussions, Actions logs/artifacts,
  releases, packages and other remote metadata separately. These were not
  included in this local-file and reachable-history audit.
- Review third-party notices for the exact distribution. The source dependency
  inventory does not clear compiled packages or container images for release.

After these checks, initialize a new repository from **only the reviewed source**
and choose an appropriate public Git author address. Publication is a separate
explicit action. Keep the private original and local operational state secure.

## Public history replacement (2026-12-08)

Prepare a parentless public snapshot from committed main plus reviewed publication changes. Preserve the private original with a verified Git bundle and separately back up unfinished work. Exclude unfinished LinkedIn documentation, scripts and marketing assets. Keep scan reports and backups outside the public source.

Before replacing the existing remote, review all branches, tags, pull requests, releases and Actions artifacts/logs. A force push does not erase cached commits, pull-request refs or forks; use GitHub support where necessary for sensitive historical content. Rotate any exposed credentials. Verify the remote main SHA immediately before an explicit force-with-lease replacement. Do not retain private-history tags or branches on the public remote.

Run build and the full root test suite in the candidate before pushing. Enable private vulnerability reporting and branch protections, keep deployment and marketing automation opt-in, and change visibility only after review. Local preparation does not publish or deploy the project.

## Candidate review (2026-12-09)

The public candidate uses one initial commit and excludes the unfinished LinkedIn files. Gitleaks 8.30.1 passed the source scan; its archive SHA-256 matches the publisher checksum. The historical finding is a Salesforce timezone test fixture, documented with a narrow inline allowance in the public source. Historical operational details remain excluded by the fresh-history boundary.

Compatible lockfile updates remove the reported critical/high dependency advisories. Five moderate findings remain in glob/minimatch chains through TypeORM and development tooling, with no automatic fix reported. Review application-supplied filesystem glob patterns before accepting untrusted input; do not treat a clean credential scan as a dependency-security certification. The dependency license inventory is refreshed for the updated lockfile.

The existing private GitHub repository has four branches, no tags, pull requests, issues, releases or Actions artifacts, and 54 workflow runs at review time. Non-main branches and historical workflow logs require private backup/review and cleanup as part of the separately authorized remote cutover. Private vulnerability reporting could not be verified (HTTP 404). Enable and verify it after the repository supports the setting and before announcing the security-reporting path. These remote steps are not completed by preparing a local snapshot.
