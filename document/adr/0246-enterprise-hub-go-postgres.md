# 0246. Enterprise cooperation hub uses a Go data plane and PostgreSQL

- **Status:** Proposed
- **Date:** 2026-12-31
- **Deciders:** Owner direction (Go/PostgreSQL enterprise hub; AGPL-3.0-only Hub with an optional commercial license; Factory aggregation contract); engineering boundary proposed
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
8. **License: AGPL-3.0-only, with an optional separate commercial license.**
   The enterprise Hub component — Go data plane, PostgreSQL schema/migrations, and the
   hub-side aggregation/key services — is licensed AGPL-3.0-only. Organizations that
   cannot accept AGPL terms may obtain a separate commercial license. The core Zeta
   runtime and local `zetacode serve` remain MIT; Zeta Terminal remains Apache-2.0.
   No MIT/Apache-2.0 code is copied into the Hub without its notice and a file-level
   licence review, and the Hub licence does not relicense the agent runtime.
9. **The Factory aggregation read model is read-only, aggregate-first, and zero-token.**
   The Hub exposes one authorized read model to the Agent Factory/`/business` surfaces;
   the same contract applies to the local Factory leader aggregator when federation is
   used. It is a projection/cache over immutable usage events and existing Work records — not
   a second fact store — and it writes nothing into member roots, boards, or sessions.
   The contract is:
   - **Board progress** comes from the existing `.zeta/board` cards and recorded
     task/handoff events, including the board schema id/version and stable stage ids.
     There is no second board store and no UI-only stage.
   - **First-level worker status** covers heterogeneous workers (Codex, Claude Code,
     Antigravity, OMP, Pi, DeepSeek Harness) through the existing external-session/ACP
     projection. External children are opaque and are never inferred or enumerated.
   - **Snapshots are zero-token.** Report and aggregation snapshots are generated
     deterministically from internal records with no model call and no token
     consumption. Optional tiny-model summaries are display aids only: bounded,
     privacy-filtered, labelled as derived, and never the source of a stage, state,
     or usage fact. With the model disabled or timing out, the deterministic
     projection is still complete.
   - **Usage is honest.** Each usage field is `reported`, `not reported`, or
     `not applicable`; tokens/cost are never inferred from text, message counts, or
     provider averages. A provider or external agent that does not report usage leaves
     the field `not reported`; a surface where usage is meaningless is `not
     applicable`. Aggregates state coverage and gaps.
   - **Visibility** follows human scopes (member, department lead, company lead,
     observer) and content levels. Leaders see aggregates and bounded summaries;
     transcript body requires a separate grant, step-up, and audit. Personal data never
     enters the organization read model; Work/Team is the only reporting source.
   - **Freshness is explicit:** `emittedAt`, sequence/watermark, `staleAfterMs`, and
     `gaps[]`. Unauthorized, unregistered, and unreachable seats are distinct gaps,
     never guessed or rendered as live.
10. **Incremental migration boundaries.** MyGo remains the Zeta Terminal shell.
   TypeScript remains the control plane; a TS→Go move happens only for a measured
   hotspot with a benchmark and an explicit migration slice, never as a wholesale
   rewrite. A plugin ABI is not part of the Hub or this ADR: it requires its own
   document/ADR and is not implemented here. These are recorded as P2/P3
   architecture boundaries, not implementation promises in this ADR.
11. **The Hub admin UI is a conventional external web application.** The
   operations/key/tenant/usage admin UI is an SPA or a server-rendered/static-asset
   web app served by the Hub, mounted under a configurable base path for reverse
   proxies. It uses normal browser sessions, CSRF protection, and the Hub's own
   auth; it is not a MyGo page, not a Terminal native shell, not the local
   `zeta-pages` bundle, and not a second agent surface. MyGo remains the Zeta
   Terminal shell. The UI reads and writes only through the Hub admin API and never
   receives provider secrets or recoverable key material.

## Reference review: AxonHub (no code reuse)

[`looplj/axonhub`](https://github.com/looplj/axonhub) was reviewed as an external
reference, not as a base, fork, dependency, or code source.

- **License boundary.** AxonHub is Apache-2.0 except its `llm/` directory
  (LGPL-3.0), with a vendored MIT frontend. The Zeta Hub remains AGPL-3.0-only
  with an optional commercial license. No AxonHub source is copied or linked:
  `llm/` is outside the reuse boundary, and Apache-2.0/MIT reuse would require a
  file-level notice and review if it ever happened.
- **Scope mismatch.** AxonHub is a full provider gateway; zeta-hub is a thin
  enterprise edge over the existing TypeScript auth-broker/gateway, not a second
  provider runtime.
- **Ideas worth reimplementing independently:** an embedded admin SPA mounted
  under a configurable `base_path` behind a reverse proxy; explicit quota windows
  with reset and consumption semantics; price-version records (effective dates)
  instead of mutating historical prices; startup config validation with actionable
  errors; container hardening (non-root, read-only filesystem, dropped
  capabilities, no secrets baked into images).
- **Do not copy:** plaintext key storage, provider credential ownership in the
  hub, request tables that store request/response bodies, the flat tenant model,
  or the `llm/` transformers. Zeta uses hashed one-owner keys, broker-owned
  provider credentials, metadata-only usage events, and the team/orgUnit
  hierarchy above.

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
- The Hub licence is settled as AGPL-3.0-only with an optional commercial option; the
  core runtime and Terminal keep their existing MIT/Apache-2.0 licences.
- The Factory read model can ship without a second store or token spend. Missing usage
  is shown as `not reported`/`not applicable`, not filled with estimates.
- MyGo and the TypeScript control plane stay in place; Go grows only at measured
  hotspots, and a plugin ABI remains a separate decision.
- The Hub admin UI is independently served as a conventional browser app; MyGo and
  Terminal native code stay out of the Hub deployment.
- AxonHub remains a read-only reference; none of its code, `llm/` transformers, or
  credential model enters the tree.

## Open points

- Exact split of provider proxying: Go hub as edge in front of the TS auth-gateway, or
  a later Go provider data plane. Settle with a benchmark, not assumption.
- The exact issuance API and key format for per-principal keys, and whether the first
  implementation extends the existing gateway client-token file or the Go hub owns the
  issuance endpoint. No second raw-provider-secret store in either case.
- Model-quota policy ownership, PostgreSQL schema/retention defaults, and hub-to-node
  authentication/rotation.
- Read-model endpoint shape, cursor/watermark fields, and how the Factory renders
  `gaps[]`; these are implementation details under decision 9, not new architecture.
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
- [Business/cooperation overview](../../docs/zeta-features.md#business--cooperation-overview)
- [Serve pages](../../docs/zeta-serve-web.md)
- [AGENTS.md §0.2.2](../../AGENTS.md)
