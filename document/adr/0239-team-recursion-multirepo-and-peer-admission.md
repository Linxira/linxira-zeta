# 0239. Team recursive delegation, multi-repo workers, and peer admission

- **Status:** Accepted
- **Date:** 2026-12-30
- **Deciders:** Zeta owner (Team/Vibe recursion, multi-repo workspace materialization, and peer interaction first slice)
- **Links:** [0128](0128-team-projects-modules-and-role-catalog.md), [0094](0094-team-persona-plugin-packs.md), [0143](0143-leader-room.md), [0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md), [Vibe and Team mode](../../docs/vibe-mode.md), [Team Hub](../../docs/team-hub.md)

## Context

Team mode was first-level only: the catalog had `maxResidents` but no depth or
worker-population limits, nested `task` descendants of a Team worker did not
inherit its module write scope and were invisible to the Team Hub/graph,
multi-project roles only materialized their primary project, linked external
repositories could not become catalog projects, and `syncMains` had no
production caller. The Team main default surface also omitted the hub,
`delegate_main`, and `control_main` coordinator tools.

## Decision

1. **Catalog policy limits.** `policy.maxDepth` (default 3, counting Team levels
   below the main), `policy.maxWorkers` (default 32; 0 = unlimited), and
   `policy.maxEphemeral` (default 0 = unlimited) are parsed, validated, reported
   by `/team status`, and enforced in the shared spawn admission. Live Team
   workers plus non-aborted nested task descendants count toward the caps;
   `maxResidents` and one-worker-per-role remain.
2. **Depth overlay.** Team worker spawns pass `task.maxRecursionDepth =
   policy.maxDepth` to the task executor, which propagates it to nested task
   settings. With the default 3, main→L1→L2→L3 works and L4 is blocked.
3. **Nested descendants.** Nested task descendants of a Team worker inherit
   its `teamWriteScope` and post-turn workspace audit (including secondary
   projects). Team persona binding and room membership stay first-level.
   Descendants are projected into the Team Hub and `team.graph.get` with parent
   links and spawn edges, bounded to 100 per Team snapshot; the graph version
   tracks their registry facts.
4. **Multi-repo and linked projects.** Spawn materializes every project in the
   role's declared scopes (git worktree or dir/docs copy). Workers receive only
   those declared materialized roots as `additionalDirectories` (capped at 32),
   never the main session's unrelated roots. Write guards, leases, and
   post-turn audit cover every binding. `project.linked: true` allows an
   absolute or `..` root for an external repository; `/team link <path>` writes
   its `.zeta/team-member.json` breadcrumb and registers the project.
5. **Peer interaction.** `team_config { op: "team.peers", mains }` is the
   explicit production path to `syncMains`. The Team main default coordinator
   surface includes the `hub` tool plus `delegate_main` and `control_main` when
   registered; `control_main` keeps its per-call interactive user approval and
   transfers no authority.

## Consequences

- Team workers can delegate through nested `task` agents without bypassing
  module scope, leases, or workspace audit.
- Multi-project roles work end to end; linked external repositories stay
  base-checkouts only and are materialized under the Team worktrees.
- Team main peers can be admitted explicitly; no automatic peer admission or
  hidden hierarchy is introduced.
- Team Hub/graph payloads stay bounded; descendants beyond the cap set the
  truncation flag instead of growing unbounded.

## Alternatives

- **Raise global `task.maxRecursionDepth`.** Rejected: it would widen non-Team
  sessions; the per-worker overlay keeps Team policy scoped.
- **Allow `vibe_spawn` from workers.** Rejected for this slice: nested
  delegation uses the existing `task` tool under the worker's scope; Team room
  membership and personas stay first-level.
- **Auto-admit every Team-mode main to `mains`.** Rejected: peer admission is
  explicit (`team.peers`), matching the room contract.
- **Copy the main session's additional directories.** Rejected: workers only
  see declared Team project roots.

## Links

- [Team catalog and scope](../../packages/coding-agent/src/team/catalog.ts)
- [Team scope and policy admission](../../packages/coding-agent/src/team/scope.ts)
- [Team workspace and audit](../../packages/coding-agent/src/team/workspace.ts)
- [Vibe/Team runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Team Hub/graph projection](../../packages/coding-agent/src/vibe/team-hub-data.ts)
- [Tests](../../packages/coding-agent/test/team/recursion-multirepo.test.ts)
