# 0218. Expandable waiting sequence for background jobs and its TSP roles

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Zeta owner (2026-12-27 1.5.44 direction: add an expandable waiting row for background jobs shared by TUI/TSP with `zeta.waiting`/`zeta.waiting.item` roles).
- **Links:** [ADR-0207](0207-tui-component-system-turn-telemetry-and-whole-turn-folding.md), [TUI docs](../../docs/tui.md), [wait tool](../../docs/tools/wait.md), [waiting component](../../packages/coding-agent/src/ui/dock/waiting.tsx)

## Context

When a run yields on background jobs, the TUI currently replaces the working-row label with a one-line `formatAsyncWaitLabel` string generated from `session.wakeSources`. That label names at most three job IDs, cannot show what each job is doing or its artifact, and has no expandable list. Tray/subagent cards already display richer job and waiting state, so a second independent wait model would duplicate the session's `wakeSources`/async-job state.

OMP 19.3.0's waiting experience (read-only reference) is a two-line minimum sequence: `⎋ Waiting for background job <id>` above `└─ ⟳ Running <description> ▸ <artifact>`, with the project/session title right-aligned and expansion to all running jobs. The tree needs explicit TSP roles and fields so TUI and TSP render the same component.

## Decision

1. **One waiting component, one data source.** Add `WaitingSequence` (`ui/dock/waiting.tsx`) fed from the existing `session.wakeSources.jobs` and `getAsyncJobSnapshot().running`; no new wait registry or scheduler. `event-controller.showAsyncWait()` populates `hud.status.waiting` while `isAwaitingAsyncWork()` is true, and clears it on a new loop, `agent_end`, idle view reset, or when no job is awaited. Non-job waits (child agents, queued results, peer messages) keep the existing working-label path.
2. **Two-line minimum and expansion.** The sequence always renders the header row and the primary job row; when more than one job is running it renders a quiet shared `zeta.ui.button` expander (`waiting.toggle`) to show all running jobs or collapse back to the primary row. The stop-wait affordance remains clickable through the same interrupt key path; the existing `Stopped waiting · N background jobs still running (/jobs)` notice stays owned by `event-controller`.
3. **TSP contract.** Add wire fields on `TspCommonProps` and roles on the shared tree:
   - `zeta.waiting` root with `jobId`, `description`, `artifact`, `expanded`, `project`;
   - `zeta.waiting.item` per job with the same fields.
   TUI text terminals paint the same two-line sequence through a role painter; Tern/TSP receives the tree and props directly. Hover/expand use the shared component layer (`zeta.ui.button` and the canonical `waiting.toggle` action), never a page-specific control.
4. **Description/artifact derivation.** Description is the job's `intent`, then `caption`, then `label`; artifact is `agent://<agentId>` for task jobs and `proc://<jobId>` for bash/eval process jobs. Project is the session name when present, else the cwd basename.
5. **Lifecycle cleanup.** The waiting sequence clears alongside the working row on teardown/transition and toggles expansion without mutating the async job manager.

## Consequences

- A yielded run waiting on jobs shows the richer sequence instead of the old single-line label, while the existing working row still handles ordinary turns and agent-only waits.
- TUI and TSP share one component tree and wire fields; no terminal-only HTML or page-specific waiting widget is introduced.
- Expanding/collapsing is local HUD state (`StatusHudModel.waitingExpanded`) and does not alter job ownership, cancellation, or delivery.
- Existing `isWaitingOnOwnWork` card dots and tray cards remain unchanged; they describe agents/jobs, while this component describes the paused main run.

## Non-goals

- No new background-job scheduler, cancellation route, or waiter registry.
- No change to `wait`, `bash`, `jobs`, or async delivery semantics.
- No reimplementation of tray/subagent cards inside the waiting row.
- No `zeta.waiting` markup generated in terminal pages; only the shared tree/TSP role contract and role painter.

## Alternatives

- **Extend `formatAsyncWaitLabel` to multiple lines.** Rejected: a string label cannot carry per-job artifacts, expansion state, or shared `zeta.ui.*` hover/button controls.
- **Render the waiting row only in Tern and keep the text label in the TUI.** Rejected: TUI/TSP must share the tree and roles; a text role painter supplies the same two-line minimum where no native host exists.
- **Subscribe a second wait-state model to async jobs.** Rejected: `wakeSources` and `isAwaitingAsyncWork()` already decide when the paused run waits; duplicating that state would drift on cancel/resume.

## Links

- [ADR-0207](0207-tui-component-system-turn-telemetry-and-whole-turn-folding.md)
- [TUI docs](../../docs/tui.md)
- [wait tool](../../docs/tools/wait.md)
- [waiting component](../../packages/coding-agent/src/ui/dock/waiting.tsx)
- [tests](../../packages/coding-agent/test/ui/dock/waiting.test.tsx)
