# Third-party components

Limosa Identitybox uses third-party software under its original licenses. The
project license does not replace those licenses or remove their notices.

[Dependency inventory](docs/licensing/dependencies.json) records the declared
licenses of exact npm versions in `package-lock.json`, reviewed on 2026-12-09.
It includes development and optional platform dependencies. Declarations come from locked or installed package metadata; unchanged package
versions retain declarations from the previous reviewed inventory, including
optional packages unavailable on this platform. Refresh this inventory when
the lockfile changes. It is an inventory, not a legal compatibility assessment.

Before distributing compiled JavaScript, containers or packaged applications,
collect and include the applicable upstream LICENSE, NOTICE and attribution files
from the actual dependency artifacts. This inventory is not a substitute for
those notices. In particular, retain Apache NOTICE files where provided and the
copyright notices required by MIT, ISC and BSD licenses.

The marketing site also loads Bootstrap from a CDN, under the MIT license:
<https://github.com/twbs/bootstrap/blob/main/LICENSE>. Review externally loaded
assets separately when bundling or changing the site. Container base images,
PostgreSQL and the separately installed gVisor runtime have their own licenses;
review the exact distributed image contents before publishing binary images.

The Limosa bird source and generation provenance are documented in
[scripts/brand/README.md](scripts/brand/README.md). Brand ownership and trademark
terms must be confirmed before release. Existing upstream notices, including
author names in dependency metadata, must not be removed as a privacy cleanup.
