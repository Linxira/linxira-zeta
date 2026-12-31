# 0246. Enterprise cooperation hub uses a Go data plane and PostgreSQL

- **Status:** Proposed
- **Date:** 2026-12-31
- **Deciders:** Owner direction (Go/PostgreSQL enterprise hub); engineering boundary proposed
- **Release target:** 1.6.0 enterprise line; not 1.5.x
- **Links:** [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0225](0225-lan-trusted-hosts-shared-model-gateway-and-terminal-remote-records.md), [auth broker/gateway](../../docs/auth-broker-gateway.md), [AGENTS.md §0.2.2](../../AGENTS.md)

## Context

Phase 1 cooperation is a small-team, boss-direct deployment: one local `zetacode serve`
owns the pages, Work reports, and the local SQLite stats/report records. It does not
need a central service.

Phase 2 serves organizations with multi-level reporting, department/router isolation,
leased lines, many concurrent provider streams, node/token usage accounting, and model
quotas. That deployment needs a shared relational store and a data plane tuned for
connection concurrency and long-lived streams. SQLite and a single TypeScript process
are not the right default for that scale.

The existing TypeScript auth broker/gateway already owns credential storage, OAuth
refresh, client tokens, account pools, and usage attribution. The hub must reuse those
contracts rather than create a second credential system.

## Decision

1. **Phase 1 remains TypeScript + SQLite.** Local `zetacode serve`, pages, Stats, report
   snapshots, IM, and Work reporting stay in the existing runtime. No Go is required for
   small-team direct deployment.
2. **Phase 2 adds an optional enterprise hub with a Go data plane and PostgreSQL.**
   The hub is enterprise-internal infrastructure, not the Zeta agent runtime, not a
   second scheduler, and not a replacement for `zetacode serve`.
   It is a **separate binary/image/release**, not embedded in local `zetacode serve` and
   not bundled with Zeta Terminal. Local/personal/LAN installations never download Go
   or PostgreSQL; only deployments that opt into the enterprise hub install it.
3. **Go owns the concurrency and accounting data plane**: HTTP/TLS ingress, streaming
   connections and backpressure, client-token/rate/quota enforcement, token/node usage
   accounting, PostgreSQL writes, and the cooperation aggregation read model.
4. **TypeScript keeps the control plane and existing contracts**: agent sessions, Team,
   local serve, auth broker credential vault/OAuth refresh, auth-gateway provider
   protocol handling, report template generation, and local SQLite records. The hub
   consumes existing auth/usage APIs; it must not duplicate provider secrets or refresh
   logic.
5. **The hub is a virtual local provider.** Clients configure one hub base URL and a
   per-principal scoped key. The key maps to a principal, team/orgUnit, allowed model
   catalog (including image/video/media entitlements) and quotas; it is never a
   provider credential. Provider credentials remain in the auth broker/hub and are
   never returned to clients. Every request is attributed to that key for usage and
   quota analysis. Keys are rotatable/revocable and hashed at rest where applicable.
6. **PostgreSQL is hub-only.** Local/personal/Work profiles keep SQLite. The hub store
   must use explicit migrations, tenant/org boundaries, retention, and audit; it is not
   the Terminal database.
7. **The hub is opt-in and separately deployed.** No default install, no implicit
   fallback to a public/unknown hub, and no path from personal data into the hub. The
   same enterprise-internal relay rules in `AGENTS.md` §0.2.2 apply.

## Deployment profiles

| Profile | Users | Runtime | Store | Go/PostgreSQL |
| --- | --- | --- | --- | --- |
| Local/personal | individual developer, same machine | `zetacode serve` TS | SQLite | no |
| LAN/small team | multi-machine developers, small-team verification | `zetacode serve` TS | SQLite | no |
| Enterprise | org leaders, multi-level reporting, complex gateways | optional Hub service | PostgreSQL | yes, hub only |

The local serve remains useful without any key form: it can use the existing
auth broker/gateway for quick LAN authentication. The enterprise hub is a separate
deployment target and an enterprise-internal relay variant.

## Consequences

- Phase 1 can ship without committing to a Go build/release line.
- The enterprise hub gets a PostgreSQL schema, a Go build, deployment manifests, and
  its own operational/security review.
- The TS and Go sides share an HTTP/event contract, not source imports. Contract
  changes require an explicit version/migration.
- Provider request execution may remain in the TS auth-gateway initially; if the
  benchmark proves that hop is the bottleneck, moving provider proxying to Go is a
  separate ADR. The hub must not silently become a second provider/auth implementation.
- Local profile isolation remains unchanged: personal content and personal reports
  never enter the hub; Work reporting is the only cooperation source.

## Open points

- Exact split of provider proxying: Go hub as edge in front of the TS auth-gateway, or
  a later Go provider data plane. Settle with a benchmark, not assumption.
- The exact issuance API and key format for per-principal keys, and whether the first
  implementation extends the existing gateway client-token file or the Go hub owns the
  issuance endpoint. No second raw-provider-secret store in either case.
- Model-quota policy ownership, PostgreSQL schema/retention defaults, and hub-to-node
  authentication/rotation.
- Benchmark gates: p95 added latency, stable concurrent streams, non-blocking usage
  accounting, CPU/memory, and SQLite-vs-Postgres write behavior on reference hardware.

## Alternatives

- **Rewrite `zetacode serve` in Go now:** rejected; it duplicates the agent/Team/auth
  control plane and creates a second runtime before any measured bottleneck.
- **Keep everything TS/SQLite for phase 2:** rejected by the owner direction and the
  expected multi-tenant concurrency/usage requirements.
- **Use a separate Python/Rust hub:** rejected; no existing production data-plane code,
  and the owner direction is Go for concurrency.

## Links

- [Auth broker/gateway](../../docs/auth-broker-gateway.md)
- [AGENTS.md §0.2.2](../../AGENTS.md)
