# 0247. Enterprise hub keys have one owner, one team, and event-time usage attribution

- **Status:** Proposed
- **Date:** 2026-12-31
- **Deciders:** Owner direction (key ownership and hierarchical usage are core)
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

## Open points

- Whether team admins issue keys through the Go hub API or the existing
  broker/gateway client-token path; the ownership model is the same.
- Whether a team can have a sub-gateway/tenant boundary in the first release, or only
  logical scopes in one hub. Prefer one hub with logical team scopes first.
- Exact key-transfer UX and whether a person can hold keys in two teams while a move
  is in progress (default: no; revoke old, issue new).
- Service-account ownership and approval flow.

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
- [AGENTS.md §0.2.2](../../AGENTS.md)
