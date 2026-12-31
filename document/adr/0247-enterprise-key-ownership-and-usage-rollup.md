# 0247. Enterprise hub keys have one owner, one team, and event-time usage attribution

- **Status:** Proposed
- **Date:** 2026-12-31
- **Deciders:** Owner direction (key ownership and hierarchical usage are core; Hub AGPL-3.0-only with an optional commercial license; Factory aggregation contract)
- **Release target:** 1.6.0 enterprise line; not 1.5.x
- **Links:** [ADR-0246](0246-enterprise-hub-go-postgres.md), [auth broker/gateway](../../docs/auth-broker-gateway.md), [AGENTS.md §0.2.2](../../AGENTS.md)

## Context

The enterprise hub is a virtual provider: each person gets a scoped client key, and
teams may configure their own model/media entitlements and quotas under the organization
cap. The hard part is not issuance; it is answering, exactly and forever:

- which keys belong to a team;
- which keys belong to which principal;
- how a request's usage rolls up through team/orgUnit;
- what happens when a person changes team or a key is rotated/revoked.

A key cannot be ambiguously shared across teams, and a quota cannot be enforced against
one owner while usage is reported against another.

## Decision

**Every key has exactly one team/orgUnit and exactly one owner.**

- `ownerType` is `principal` or `team` (a team service key). A key with a principal
  owner also records its team/orgUnit. A team key has no person attribution.
- A key never belongs to two teams. Moving a person to another team revokes the old
  key and issues a new one; there is no silent reassignment. Any explicit transfer is
  audited and does not rewrite historical usage.
- A parent team/orgUnit scope creates child keys only within its model/media
  entitlements and remaining quota. Team admins can self-configure inside that cap;
  they cannot broaden it.
- The hub stores only key hashes/references, never recoverable provider credentials.
  Key creation reveals the secret once; rotation/revocation are explicit.
- Each request writes an immutable usage event containing key id, principal id,
  team/orgUnit at request time, model, client, token/cost fields, and timestamp.
  Aggregates are computed from events by key → principal → team → orgUnit.
- Leaders see aggregates only for their scope; top-level sees the whole org. Team
  admins see their team; principals see their own. Personal content/reports never enter
  this ledger or leader views.
- Key lifecycle and inventory are an IT/operations admin plane. Leaders receive the
  aggregated report stream, not key inventory or secret-management actions.
- **Admin UI.** Key/tenant/quota administration is a conventional external web app
  served by the Hub — an SPA or server-rendered/static assets under a configurable
  base path — with browser session and CSRF authentication. It is not MyGo, a
  Terminal native shell, or the local `zeta-pages` bundle, and it never displays
  provider credentials or recoverable key material.
- **AxonHub reference.** AxonHub is reference-only under
  [ADR-0246](0246-enterprise-hub-go-postgres.md): its quota-window and
  price-version ideas may inform the schema, but no source is copied. Plaintext
  key storage, provider credential ownership in the hub, request tables that store
  bodies, a flat tenant model, and the `llm/` transformers are rejected.
- **Licence.** The key/usage service is part of the enterprise Hub component and is
  licensed AGPL-3.0-only; an optional separate commercial license is available for
  organizations that cannot accept AGPL terms. The core Zeta runtime and local
  `zetacode serve` remain MIT; Zeta Terminal remains Apache-2.0. This does not change
  the key-ownership model or expose provider credentials.
- **Factory aggregation read model.** The append-only usage events feed the read-only
  Factory/`/business` projection; they are not a second fact store and never expose
  key secrets or inventory to leaders. The same contract as
  [ADR-0246](0246-enterprise-hub-go-postgres.md) decision 9 applies:
  - Board progress is projected from existing `.zeta/board` cards and task/handoff
    events; first-level heterogeneous workers (Codex, Claude Code, Antigravity, OMP,
    Pi, DeepSeek Harness) are projected from the existing external-session/ACP status.
  - Snapshots are deterministic and zero-token; an optional model summary is a
    labelled display aid, never a source of a stage, state, or usage fact.
  - Every usage field is `reported`, `not reported`, or `not applicable`. Tokens/cost
    are never inferred from text or provider averages; a missing report stays missing
    and the aggregate states its coverage.
  - Only Work/Team data enters the organization view; personal data never does.
    Unauthorized, unregistered, and unreachable seats are distinct gaps, not zeroes.

## Consequences

- The ownership table is authoritative: no key can be counted in two teams, and no
  team can claim another team's key.
- Quota enforcement and usage reporting use the same ownership record, so they cannot
  disagree.
- Key rotation and team moves create new key ids; audit links old/new ids without
  rewriting old usage.
- PostgreSQL needs a key lifecycle table, entitlement/scope table, and append-only
  usage event table; local SQLite remains unrelated.
- A person/service can hold multiple keys (for example one per device) only when each
  key is explicitly created under the same principal/team; the UI must show all of them.
- The Hub's AGPL-3.0-only + optional commercial licence boundary is settled; local
  serve, the agent runtime, and Terminal keep their existing licences.
- The Factory read model consumes usage aggregates without key inventory, and reports
  unreported/not-applicable usage as gaps rather than fabricated zeros.
- The admin UI is an independently served browser app with a configurable base path;
  it does not pull the Hub into MyGo, Terminal native code, or the local pages bundle.

## Open points

- Whether team admins issue keys through the Go hub API or the existing
  broker/gateway client-token path; the ownership model is the same.
- Whether a team can have a sub-gateway/tenant boundary in the first release, or only
  logical scopes in one hub. Prefer one hub with logical team scopes first.
- Exact key-transfer UX and whether a person can hold keys in two teams while a move
  is in progress (default: no; revoke old, issue new).
- Service-account ownership and approval flow.
- Read-model aggregation cadence and the exact field set exposed to the Factory; the
  `reported`/`not reported`/`not applicable` semantics are fixed by the decision.

## Alternatives

- **Keys keyed by team only:** rejected; loses per-person attribution and allows shared
  keys with ambiguous usage.
- **Keys keyed by person only:** rejected; service keys and team-owned automation have
  no team owner.
- **Reassign the same key on team move:** rejected; rewrites attribution and breaks
  quota/audit history.
- **Separate per-team gateways with their own key stores:** rejected as the first
  implementation; duplicates the hub and makes org aggregation ambiguous.

## Links

- [ADR-0246](0246-enterprise-hub-go-postgres.md)
- [Auth broker/gateway](../../docs/auth-broker-gateway.md)
- [Business/cooperation overview](../../docs/zeta-features.md#business--cooperation-overview)
- [AGENTS.md §0.2.2](../../AGENTS.md)
