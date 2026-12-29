# 0237. Standalone per-process page host and shared Stats owner

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (standalone-first boundary plus shared Stats ownership request)
- **Links:** [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0180](0180-next-version-surface-and-serve-unification.md), [ADR-0183](0183-adr-0180-serve-stats-settings-tabs-and-theme.md), [ADR-0101](0101-scoped-external-pages-fallback.md), [Zeta serve web](../../docs/zeta-serve-web.md), [Stats](../../docs/stats.md), [REQ-308](../requirements-ledger.md)

## Context

Standalone `zeta` has no `zetacode serve` process. Opening `/pages team` (or
another scoped page) used to require a registered serve, which forced users to
start or switch to Zeta Code merely to view their current process's Team state.
The standalone process already owns the same `PagesHost`, `webGatewayFetch`,
and built page bundle in-process, so a separate serve was unnecessary.

Separately, Stats could be started by more than one process on the same
`stats.db`: a reused dashboard returned a non-owner handle while the reusing
process still called `statsLive().start()`, creating a second writer. The 24h
range also read zero when an unrelated historical rollup backlog exceeded the
global exact-read threshold, even though the 24h window itself was small and
had fresh raw rows.

## Decision

1. **Standalone page host is per-process and ephemeral.** When standalone
   `zeta` opens a scoped page, it starts an in-process loopback HTTP listener
   that mounts the existing `pagesHost()` (`/health`, `/api/v1/*`), the
   in-process `webGatewayFetch` bridge (`/api/*`), the built static pages
   (`/pages/*`, `/zeta-pages/*`, direct entries), and the same-origin Stats
   proxy. It does not start `zetacode serve`, a daemon, IM channels, or a
   discovery registration. The listener dies with the process.
2. **Port-owner conflicts fall back, never kill.** The standalone page host
   prefers an ephemeral port; an optional `ZETA_PAGE_HOST_PORT` that is held by
   another listener falls back to ephemeral. The Stats host keeps the existing
   reuse/fallback contract (a compatible dashboard is reused; a foreign holder
   is left alive and an ephemeral port is bound).
3. **One shared Stats writer.** `serve` is the preferred Stats owner when it is
   alive: `zetacode stats` and the standalone page host discover its published
   `statsUrl` and reuse it. Independently, `StatsLive` holds a per-database
   single-writer lease; a process that does not own the dashboard does not
   start ingest. A reused dashboard's owner is the only process syncing and
   rolling up `stats.db`.
4. **Range-scoped rollup exactness.** Rollup dirty-hour exactness is evaluated
   for the requested range, not only globally. A narrow range such as `24h`
   reads its raw rows while unrelated historical hours remain dirty, so the
   dashboard never reports zero merely because a first full rollup is still
   running.

## Consequences

- Standalone `zeta` `/pages` works for Team/Rooms/IM/Models/Board/Plugins/
  Settings/Remote pages without switching to Zeta Code; `serve` remains the
  optional shared host for IM/2FA and multi-client sessions.
- Reusing a Stats dashboard no longer creates a second ingest writer, removing
  the main `database is locked` path and keeping the 24h dashboard populated
  during an initial rollup.
- Each standalone process has its own loopback port; URLs are not stable across
  restarts, which is intentional for a per-process host.

## Alternatives

- **Auto-start `zetacode serve` from standalone `zeta`** — rejected: it violates
  ADR-0139 standalone-first and would start IM/2FA/listeners the user did not
  ask for.
- **Bind a fixed standalone page port** — rejected: multiple standalone
  processes would collide, and killing another process's listener is unsafe.
- **Allow multiple Stats writers** — rejected: SQLite write contention and
  stale rollup state; one owner plus a single-writer lease is simpler and
  observable.

## Links

- [ADR-0139](0139-standalone-first-serve-optional.md)
- [ADR-0180](0180-next-version-surface-and-serve-unification.md)
- [ADR-0183](0183-adr-0180-serve-stats-settings-tabs-and-theme.md)
- [Zeta serve web](../../docs/zeta-serve-web.md)
- [Stats](../../docs/stats.md)
- [REQ-308](../requirements-ledger.md)
