# enterprise/

This tree is the optional enterprise line of Zeta. It is not used by
`zetacode serve`, the `zetacode` CLI, Zeta Terminal, npm packages, or local
profiles. The local line remains TypeScript + SQLite; PostgreSQL and the Go hub
exist only in enterprise deployments.

`hub/` is a standalone Go module for the planned 1.6.0 `zeta-hub` gateway.
Everything inside it is `internal/`; the only external contract is HTTP/JSON
plus the PostgreSQL schema, so the module can move to a separate repository
later without changing clients.

## License boundary

The standalone `hub/` module is **AGPL-3.0-only** (see
[`hub/LICENSE`](hub/LICENSE)), with a separate commercial license available
from the owner. The rest of the repository remains MIT/Apache-2.0; do not copy
the hub's license text or headers into other trees.

The hub never stores provider credentials. Provider OAuth refresh, account
pools, and provider protocol handling remain in the existing TypeScript
auth-gateway.

## Release line

The hub is versioned separately (`hub/VERSION`, tag prefix `zeta-hub-v`). It is
not part of the 1.5.x release scope, the root `package.json`, the Bun
workspace, or the `zeta/pi` image. `enterprise/` is excluded from all three
root Docker ignore files.

Start with [`hub/README.md`](hub/README.md).
