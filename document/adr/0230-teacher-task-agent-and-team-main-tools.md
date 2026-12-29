# 0230. Teacher as a bundled task agent and user-granted Team main tools

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (explicit 2026-12-29 request to make `teacher` a real task subagent and let users grant the Team main extra tools)
- **Links:** [0147](0147-agent-presets-and-groups.md), [0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md), [0128](0128-team-projects-modules-and-role-catalog.md), [0112](0112-peer-main-sessions-no-pm-leader.md), [Team Hub](../../docs/team-hub.md), [Task](../../docs/tools/task.md), [Agent modes](../../docs/agent-modes.md)

## Context

`teacher` existed only as a Team role/persona template. Ordinary Coding Agent
sessions could not spawn it through `task`, and its model configuration lived
outside the task-agent model path. The owner also needs a small, explicit way
for a Team main to retain a few editing/verification tools in the rare cases
where coordination alone is insufficient, without changing the default Team
contract or adding a second tool protocol.

## Decision

1. **Ship `teacher` as a bundled read-only task agent.** It is available in
   ordinary mode as `task` with `agent: "teacher"` and in the `/agents` hub. Its
   tools are the read-only knowledge-specialist set (`read`, `find`, `grep`,
   `glob`, `ast_grep`, `web_search`), it has no spawning policy, and it carries
   a task-contract prompt rather than an identity claim.
2. **Reuse the advisor model configuration.** The bundled teacher model list is
   `["@advisor", "@smol"]`: the configured advisor role wins, with the fast
   `smol` role as the fallback. Per-agent `modelAgents.teacher` and the normal
   model resolution precedence still apply.
3. **Reuse the same teacher contract in Team.** The existing Team `teacher`
   role/persona template continues to install the resident, read-only
   (`write: false`) first-level peer, but its exact-slug preset binding now
   resolves to the bundled `teacher` task agent, so tools and default model do
   not drift between ordinary and Team modes. `/team teacher` and
   `team_config` template sugar remain the Team installation path.
4. **Allow user-owned Team main tool grants.** Add optional
   `policy.mainTools: string[]` to the Team v2 catalog, containing canonical
   built-in tool names. Owners use
   `/team main tools [list|add|remove|set|reset] [tool ...]`; writes validate
   the whole catalog atomically and audit `config.main.tools`. The active Team
   main reapplies its base coordinator tools plus `mainTools` immediately;
   `/team off` restores the pre-Team toolset. Absent/empty `mainTools` keeps
   the existing coordinator surface. `team_config` does not self-grant tools;
   the user-owned slash command is the grant path, and disabled/unknown tools
   are not activated.
5. **No second protocol or scheduler.** Team worker tools, room tools, and
   `team_config` keep their existing contracts; main tool grants are additive
   policy on the existing Team entry path.

## Consequences

- Ordinary `task` callers can request `teacher` without entering Team mode, and
  configuring the advisor role also configures teacher's default model.
- Team teacher workers use the same read-only tool set and model defaults as
  ordinary teacher subagents; the Team persona still adds Team room reply
  boundaries.
- Team main tool grants are explicit, inspectable in `.zeta/team.json`, shown
  by `/team status`, and reversible with `reset` or `/team off`.
- The Team main can still edit when an owner grants `edit`/`write`/`bash`; the
  default coordinator-only contract and existing module/lease rules are
  unchanged. Owners remain responsible for choosing tools consistent with the
  Team's write-lease model.

## Alternatives

- **Make advisor the teacher runtime** — rejected: advisor is passive
  transcript review with no task session, spawn contract, or Team room
  participation; only the model configuration is shared.
- **Keep a separate Team-only teacher definition** — rejected: tools and model
  defaults would drift between ordinary and Team modes.
- **Let the Team main self-grant tools through `team_config`** — rejected:
  tool exposure is a user-owned capability decision; the slash command remains
  the explicit grant path.
- **Add a second Team tool protocol** — rejected: the existing Team toolset and
  catalog policy are sufficient.

## Links

- [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md), [ADR-0128](0128-team-projects-modules-and-role-catalog.md), [ADR-0112](0112-peer-main-sessions-no-pm-leader.md)
- [Team Hub](../../docs/team-hub.md), [Task](../../docs/tools/task.md), [Agent modes](../../docs/agent-modes.md)
- Tests: `packages/coding-agent/test/team/teacher-task-agent.test.ts`, `packages/coding-agent/test/team/main-tools.test.ts`, `packages/coding-agent/test/team-mode-lifecycle.test.ts`
