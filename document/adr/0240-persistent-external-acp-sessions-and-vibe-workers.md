# 0240. Host-owned persistent external ACP sessions and Vibe/Team external workers

- **Status:** Accepted
- **Date:** 2026-12-30
- **Deciders:** Zeta owner via delegated engineering slice (2026-12-30)
- **Links:** [0214](0214-external-agent-dispatch-in-1-5-44.md), [0126](0126-acp-is-a-host-client.md), [0127](0127-vibe-roles-are-durable.md), [0128](0128-team-projects-modules-and-role-catalog.md), [0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md), [Vibe and Team mode](../../docs/vibe-mode.md), [Team Hub](../../docs/team-hub.md), [ACP](../../docs/acp.md)

## Context

ADR-0214 established one external-agent catalog, explicit per-agent launch
consent, a private credential-brokered environment, and the `task` closed
loop. Its launcher (`packages/coding-agent/src/external-agents/launcher.ts`)
planned and ran one prompt by spawning a fresh ACP child per call.

Vibe and Team workers are long-lived resident or ephemeral sessions driven by
`vibe_spawn`/`vibe_send`/`vibe_wait`/`vibe_list`/`vibe_kill`. Their turns run
as existing `AsyncJobManager` jobs and publish `SingleResult`, compact
`<vibe-turn>` results, and `agent://<id>` artifacts. A resident external worker
must keep one host-owned ACP process/session alive across turns instead of
respawning per prompt, and it must do so without adding a second scheduler,
store, or credential path.

## Decision

1. **One host-owned persistent ACP session manager.**
   `packages/coding-agent/src/external-agents/session.ts` exports
   `ExternalAgentSession`, which owns at most one ACP child process and one ACP
   session. Launch planning remains `planExternalAgentLaunch` (consent, install
   detection, explicit executable, private env, no implicit `npx`, no
   `process.env` forwarding). Startup performs `initialize` with
   `clientCapabilities: {}`, negotiates `authMethods`, authenticates only when
   configured/injected credentials require it or `session/new` returns
   `auth_required`, and creates `session/new` or resumes through
   `session/load` when the agent advertises `loadSession`. Prompts are queued
   strictly one at a time; cancellation sends `session/cancel` and tears down
   the child only after a bounded grace. `close()` sends `session/close`,
   terminates the child within a bounded grace, and is idempotent. A crash
   rejects the in-flight prompt; the next prompt resumes through `session/load`
   under `restartPolicy: "resume"`, starts fresh under `"fresh"`, or fails
   clearly under `"fail"`.
2. **One-shot `task` dispatch shares that implementation.**
   `runExternalAgentPrompt` is a wrapper over `ExternalAgentSession`, so the
   `task` closed loop and persistent Vibe/Team workers use the same launch,
   auth, environment, and session lifecycle code.
3. **Explicit external selector on Vibe/Team spawn.**
   `vibe_spawn` accepts optional `externalAgent` (catalog id or `external:<id>`)
   with `cli` optional; `/team spawn` accepts `--external-agent <id>`; Team
   roles accept optional `externalAgent`. Existing `fast`/`good` internal
   workers are unchanged. External workers run through the existing
   `VibeRecord`, `AsyncJobManager`, compact turn-result template, output
   artifact (`<id>.md` / `agent://<id>`), role/lifecycle, Team workspace cwd,
   module leases, and post-turn workspace audit. They support `vibe_send`
   (queued while a turn is in flight), `vibe_wait`, `vibe_list` (showing
   `external:<id>`), and `vibe_kill` (cancels the turn and closes the ACP
   session/child). Resident workers remain `longTerm` persistent ACP sessions;
   ephemeral workers close after an accepted turn or TTL.
4. **Bounded external contract, no fake parity.**
   External workers reject `outputSchema`/`schemaMode`, `thinking`, and Vibe
   goal mode because ACP adapters do not expose those local Zeta contracts.
   Best-effort session ids are persisted in Vibe lifecycle configure events so
   rehydration attempts `session/load` and falls back to a fresh session when
   the adapter cannot load it. Direct Team room message injection into external
   workers is not wired; the director addresses them with `vibe_send`.
5. **Failure semantics.**
   Denied consent and missing binaries fail during preflight before any worker
   record or child exists. Auth/protocol/startup failures tear down the spawned
   child before rejecting. A child crash never leaves a live process behind,
   and kill/mode exit/suspend/retire close persistent children within the
   existing Vibe teardown grace.

## Consequences

- Resident external workers keep ACP conversation state across turns with one
  child and a serialized prompt queue while still delivering through the
  existing Vibe async jobs and turn-result/artifact contracts.
- `task` one-shot dispatch and Vibe/Team workers cannot drift on ACP handshake,
  auth, consent, or environment handling.
- External worker limitations are explicit (no structured verdict schema,
  thinking selector, goal mode, or direct Team room injection).
- Process restart resumes only when the adapter supports `session/load` and the
  persisted ACP session still exists; otherwise the worker starts fresh.

## Alternatives

- **Spawn a fresh ACP child per Vibe turn.** Rejected: loses resident
  conversation state and re-audits consent/auth on every message.
- **Add a separate external-worker scheduler/manager.** Rejected by ADR-0214
  and the Vibe invariant: turns remain `AsyncJobManager` jobs on the existing
  `VibeRecord`/queue contract.
- **Register external workers as local `AgentSession` refs.** Rejected: ACP
  children do not have local JSONL transcripts/tool sessions, and pretending
  they do would break lifecycle parking/revival invariants.
- **Silently allow ACP permission requests for external Vibe workers.** Rejected
  by ADR-0126: launch consent is not a silent capability grant; absent an
  explicit permission policy, requests are denied.

## Links

- [docs/vibe-mode.md](../../docs/vibe-mode.md)
- [docs/team-hub.md](../../docs/team-hub.md)
- [docs/acp.md](../../docs/acp.md)
- [session.ts](../../packages/coding-agent/src/external-agents/session.ts)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [session tests](../../packages/coding-agent/test/external-agents-session.test.ts)
- [Vibe external worker tests](../../packages/coding-agent/test/vibe/external-worker.test.ts)
