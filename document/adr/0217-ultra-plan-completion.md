# 0217. Ultra Plan completion: one plan entry, explicit workflow table, and Plan → Goal state

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Zeta owner (2026-12-27 1.5.44 direction: finish `/plan` and `/plan-ultra` parity across TUI/IM/gateway, document the three workflows, expose Plan→Goal state in Hub/status).
- **Links:** [ADR-0207](0207-tui-component-system-turn-telemetry-and-whole-turn-folding.md), [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [Plan approval](../../docs/plan-approval.md), [Agent modes](../../docs/agent-modes.md), [builtin mode commands](../../packages/coding-agent/src/slash-commands/builtin-modes.ts)

## Context

Plan mode already has three workflows (`parallel`, `iterative`, `ultra`) and approval transitions into goal mode, but the entry points drifted:

- `/plan-ultra` was implemented in the TUI command handler and attach/IM intercepts but was not registered as a builtin slash command, so ACP/RPC/gateway slash dispatch could not resolve it.
- `/plan` had only a TUI handler; headless hosts fell through to the model prompt.
- `workflow` was stored in `PlanModeState` and journaled, but `SessionModeState`/status/Hub projections only exposed active/inactive (no workflow/objective).
- Plan approval armed goal mode without a durable marker that the goal came from an approved plan, so Hub/status could only show `Goal`, not `Plan → Goal`.

## Decision

1. **One entry contract.** Register `/plan` and `/plan-ultra` in the unified builtin slash-command registry with a shared headless handler. The handler uses `AgentSession.enterPlanMode(task, { workflow, objective: task })` and `exitPlanMode()` for a bare toggle, and checks `plan.enabled`. TUI keeps its interactive overlay/proposal presentation via `handleTui`; ACP/RPC/`serve` gateway dispatch use the same headless `handle`.
2. **IM uses the same request path.** `!plan`/`@plan`/`/plan` call `planRequest(title)` (workflow `parallel`); `!plan-ultra`/`@plan-ultra`/`/plan-ultra` call `planRequest(title, "ultra")`. Both prefixes require a task and share the existing remote plan approval handler.
3. **Agent `mode` tool parity.** `userAskedForPlanMode` recognizes `/plan`, `/plan-ultra`, and `/ultra plan`; `mode enter workflow=iterative|ultra` remains the direct session API for all three workflows.
4. **Workflow and objective are observable.** `SessionModeState.plan` carries `workflow` and `objective`; status-line facts and the start screen show `Ultra Plan`/`Iterative Plan` variants; the Pages Hub `PlanState` carries `workflow` and `objective`.
5. **Plan → Goal is an explicit stage marker.** `GoalModeEntryOptions.origin = "plan"` is set by both TUI plan approval and remote/IM `approveRemotePlan`; `GoalModeState.origin` is projected into `SessionModeState.goal`, status-line facts, and Pages Hub `GoalState`.origin. The status/start-screen mode label reads `Plan → Goal` while that goal is active; the Hub reports `activeMode: "goal"` plus `goal.origin: "plan"`.
6. **Documentation table.** `docs/plan-approval.md` carries the difference table for entry, tools, artifacts, approval, and exit across `parallel`/`iterative`/`ultra`; both `docs/plan-approval.md` and `docs/agent-modes.md` describe the unified entry and two-stage state.

## Consequences

- `/plan` and `/plan-ultra` behave identically in TUI, ACP/RPC, web gateway, and IM request prefixes; there is no host-specific plan entry that falls through to model text.
- Existing journaled `PlanWorkflow` values remain compatible; absence defaults to `parallel`.
- Hub snapshot validation accepts the additive `PlanState.workflow`/`objective` and `GoalState.origin` fields; older snapshots without them remain valid.
- Approval paths that arm a goal from a plan now show `Plan → Goal`, while `/goal`-created goals keep the plain `Goal` label.
- The TUI's interactive plan review overlay and the headless handler share the same session core, so approval behaviour and tool/challenge restoration stay single-sourced in `AgentSession`.

## Non-goals

- No fourth workflow and no new mode ID; ultra remains a Plan workflow.
- No second plan approval UI in IM or the gateway; both reuse `approveRemotePlan` / the proposal handler.
- No change to plan-file artifacts or tracking mirroring.
- No new persistence file for workflow/origin beyond existing journaled `mode_change` data and live session state.

## Alternatives

- **Keep `/plan-ultra` as a TUI-only command with an attach intercept.** Rejected: ACP/RPC/gateway slash dispatch would still drop it or forward it as prompt text.
- **Expose only `activeMode` in Hub and rely on the client to infer Plan→Goal.** Rejected: the Hub client cannot know whether a goal came from plan approval; an explicit origin marker is needed for a readable two-stage state.
- **Add a separate `ultra-plan` execution mode.** Rejected: ultra is a Plan workflow with the same approval and exit contract; a mode would duplicate state and block Plan→Goal handoff.

## Links

- [Plan approval](../../docs/plan-approval.md)
- [Agent modes](../../docs/agent-modes.md)
- [builtin mode commands](../../packages/coding-agent/src/slash-commands/builtin-modes.ts)
- [Hub state contract](../../packages/coding-agent/src/server/pages-host/protocol/contracts/state.ts)
- [tests](../../packages/coding-agent/test/ultra-plan-completion.test.ts)
