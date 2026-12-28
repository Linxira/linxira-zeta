# control_main

> Executes one allowlisted mode command on another main agent after explicit per-call user approval, through the target's own mode controller (ADR-0226).

## Source

- Entry: `packages/coding-agent/src/tools/control-main.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/control-main.md`
- Runtime / target-side execution / audit: `packages/coding-agent/src/main-delegation/runtime.ts`
- Target wiring: `packages/coding-agent/src/sdk.ts` (main sessions), `packages/coding-agent/src/session/agent-session.ts` (`setIrcMessageInterceptor`)
- TUI state observation: `packages/coding-agent/src/modes/interactive-mode.ts` (`#syncModesFromSession` on `state_version_changed`)

## Inputs

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | `string` | Yes | Exact live main peer (agent id, live session id, or workspace-qualified main address). Self, subagents, advisors, ambiguous and offline targets are refused. |
| `command` | `"mode.enter:vibe" \| "mode.enter:team" \| "mode.exit"` | Yes | Initial allowlist. `mode.exit` leaves Vibe or Team mode back to Coding. |
| `reason` | `string` | No | Short reason shown in the user approval prompt. |
| `timeoutMs` | `number` | No | Maximum wait for the target's local execution/ack; default 30000 ms. |

## Outputs

- Success: `content[0].text` reports the command applied and the target; `details` (`ControlMainToolDetails`) carries `result` (`ControlMainResult` with `ok: true`, `changed`, `mode`, `message`, `state`) and the full `envelope`.
- Structured failure (conflict/busy/forbidden/unsupported): `isError: true`; `details.result` is `{ ok: false, command, code, message, state? }` with `code` one of `conflict | busy | forbidden | unsupported_command | failed`.
- Denial / no UI / unanswered prompt: `ToolError` (no command sent).

## Authorization

- Only a main coordinator may call `control_main`, and only against another main.
- Every call opens an explicit user-visible confirmation (`Allow once` / `Deny`) showing the actor, target, command and optional reason. There is no remembered "Always allow" grant: each command is approved per call and can be denied.
- A session with no interactive UI is refused with no command sent.
- Authorization is never inferred from room text, a message body, or a delegated assignment. The assignment metadata is set only by this tool after the user approval; ordinary agents cannot set it through chat tools.
- The tool's own approval declaration is `allow` at the `exec` tier (same rationale as `ask_session`) so a permissive `tools.approvalMode` cannot silently execute a controlled mode switch without the dedicated prompt.

## Target-side execution

1. The target's IRC message interceptor recognizes a `kind: "control"` assignment before it can enter the transcript; no model turn is started.
2. The target verifies the command allowlist, that it is a registered main root, that it is not busy (`isBusyForSnapshot`/`isStreaming`), and that its mode controller is attached.
3. It applies the command through `AgentSession.enterMode`/`exitMode` — the same shared mode controller the CLI/backend RPC paths use — and lets the target's own checks run:
   - `mode.enter:vibe`: Plan/Goal/Team conflicts, Vibe state, worker scope (`enterVibeMode`);
   - `mode.enter:team`: Plan/Goal/Vibe conflicts, Team project context and scope (`enterTeamMode`);
   - `mode.exit`: refuses while Plan or Goal is active (only the user may end those); exits Vibe or Team; already Coding is an idempotent `changed: false`.
4. The target returns a result envelope with the structured `ControlMainResult`; a remote target replies over the same mesh transport (`noQueue`) with local execution/ack, never a faked success.
5. Mode changes bump the session state version, so web-gateway `mode_changed` events and the TUI's `state_version_changed` observer reflect the target's actual mode controller state.

## Audit

Both sides append a `main-control-audit` custom session entry:

- Coordinator: `phase: "decision"` (actor, target, command, decision: `allow-once | deny | no-ui | timeout`) and `phase: "result"` (assignment id, structured result/error).
- Target: `phase: "result"` with actor, target, command, assignment id and the structured `ControlMainResult`.

Audit writes are best-effort observability over the existing session transcript mechanism; a write failure is logged and does not alter the command outcome.

## Limits

- Only the three allowlisted commands; no general shell or unrestricted remote control.
- Cross-process targets require the machine-local mesh (workspace-qualified addresses) to be running; without it the target is unknown/offline and the call fails without sending.
- The ordinary `mode` tool remains restricted: agents still cannot enter `goal`, `vibe` or Team on their own, and room text/assignment payloads grant no authority.
