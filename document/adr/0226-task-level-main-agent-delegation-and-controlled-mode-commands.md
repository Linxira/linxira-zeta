# 0226. Task-level main-agent delegation and user-authorized mode commands

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (2026-12-28 direction: task-level delegation, true subagents vs managed mains, Team/Rooms over IRC, traditional subagents unchanged)
- **Links:** [0112](0112-peer-main-sessions-no-pm-leader.md), [0139](0139-standalone-first-serve-optional.md), [0213](0213-cross-session-ask-through-serve.md), [0222](0222-team-subrooms-ordered-simulation-and-casting.md), [mode tool](../../docs/tools/mode.md), [Agent hub](../../docs/agent-hub.md), [Rooms](../../docs/rooms.md), [roadmap](../roadmap.md)

## Context

Main agents are peer sessions: ADR-0112 forbids implicit reporting lines,
manager/leader layers, and automatic message forwarding between them. A main
agent can already ask a closed or past session one approved message through
`zetacode serve` (ADR-0213), and `workspace_run` can dispatch a synchronous run
through the serve/router path when that hook is present. Neither is a general
task-level assignment with an asynchronous result contract.

`agent://` reads a peer's final output/status artifact; it is not a chat or
control channel. Team/Rooms already provide the direct coordination surface
(room log, replies, ordered rounds) for members that share a room. Traditional
`task`/Vibe subagents already have a real parent-child lifecycle and return
their result through the task result plus the `agent://` artifact.

The owner wants a main agent (the coordinator talking to the user) to delegate
a bounded task to another main agent and receive the result automatically for
that assignment, without creating a second scheduler or an implicit permanent
reporting line. The owner also wants the coordinator to execute a small,
explicitly user-authorized set of commands on another main agent, starting with
switching that target to Vibe or Team so the target can use its own workers in
a more suitable working form. Existing `mode` policy refuses agent-initiated
`goal`/`vibe` entry because those modes grant autonomy only the user can grant;
`/team` is a user-facing command. Those restrictions must not be weakened for
ordinary agents or ordinary room messages.

## Decision

1. **Task-level main delegation is a bounded assignment, not a reporting line.**
   A coordinator main can create a `delegate_main` assignment targeting one
   exact main (workspace/session/peer). The assignment carries an
   `assignmentId`, the task, optional structured output requirements, and
   timeout/cancel semantics. It uses the existing main-session transport
   (IRC/mesh/room log when available; the existing serve/router path for a
   closed/past session). It does not add a second scheduler or a durable
   offline queue. Only the target turn associated with the `assignmentId`
   automatically returns a result; ordinary user conversation does not report
   back. The result envelope has an inline summary/final text, optional
   structured fields, and an artifact reference for full output/status
   (`agent://` or the existing session artifact). Result delivery reuses
   `AsyncJobManager` for asynchronous work and remains visible/cancellable by
   the user. Per-target concurrency, timeout, busy/offline errors, and
   assignment-loop prevention are explicit; no authority or permission is
   transferred by an assignment.

2. **Controlled mode commands are a separate, explicit user-authorized path.**
   The coordinator may execute a whitelisted command on a target main only when
   the user has explicitly delegated that capability for the target. The first
   allowlist is `mode.enter: vibe`, `mode.enter: team`, and `mode.exit` (back to
   Coding). The target main applies the switch in its own runtime through its
   existing mode controller and checks its own preconditions/mutual exclusion
   (Plan/Goal/Vibe/Team state, Team project context, worker scope). The
   command is audited (actor, target, command, result), can be revoked/denied,
   and is never inferred from ordinary room text or an assignment's payload.
   The ordinary `mode` tool remains restricted: it cannot be used by arbitrary
   agents to enter `goal`/`vibe`/Team. A general shell or unrestricted
   remote-control command is out of scope.

3. **`agent://` stays an artifact/status surface; Team/Rooms use IRC/room log.**
   In Team and Rooms, coordination, replies, and assignment notifications use
   the existing IRC/mesh/room-log mechanisms, with `assignmentId`/reply
   correlation where applicable. `agent://` continues to read final output,
   structured result, and status artifacts; it is not a chat channel and is not
   used to transport commands. Traditional `task`/Vibe subagent lifecycle,
   result delivery, and `agent://` artifacts are unchanged.

4. **Long-term relationships are a separate decision.** Whether a
   user-designated worker is a true subagent (spawned through the existing
   `task`/Vibe worker contract) or a managed main (an independent main with an
   explicit, revocable supervisor binding) is not decided by this ADR. Neither
   may be called a "fake subagent"; any persistent supervisor/reporting binding
   requires its own ADR and an explicit ADR-0112 exception. Main-created group
   chats reuse the existing Rooms/Team room infrastructure and are deferred
   until that relationship model is settled.

## Consequences

- The coordinator can delegate bounded work to peer mains and receive an
  automatic, correlated result without creating an implicit permanent hierarchy
  or a new scheduler.
- A delegated main can be placed into Vibe or Team only through an audited,
  user-authorized control path; the target's own mode rules remain authoritative.
- Team/Rooms keep one coordination log and `agent://` keeps one artifact
  contract; no duplicate message delivery or chat path is introduced.
- The first implementation must define exact target discovery, result
  correlation, and audit storage within existing session/mesh records; it does
  not add a new durable assignment database.
- Long-term managed-main and main-created group-chat work remains open and
  cannot silently acquire ADR-0112 authority.

## Alternatives

- **Reuse `workspace_run` unchanged** — rejected as the complete answer: it is
  synchronous and tied to the serve/router hook; it has no correlated
  assignment result, cancellation/async lifecycle, or user-authorized control
  command contract.
- **Treat `agent://` as the communication bus** — rejected: `agent://` is a
  read surface for final artifacts/status, not a chat or command channel;
  Team/Rooms already own direct coordination.
- **Relax the `mode` tool so any agent can enter Vibe/Team** — rejected:
  autonomy-granting modes remain user-controlled; delegation must be explicit,
  target-scoped, auditable, and revocable.
- **Add a permanent supervisor/reporting hierarchy now** — deferred: it is the
  separate long-term relationship decision (true subagent vs managed main) and
  would require an ADR-0112 exception.

## Links

- [ADR-0112](0112-peer-main-sessions-no-pm-leader.md), [ADR-0213](0213-cross-session-ask-through-serve.md), [ADR-0222](0222-team-subrooms-ordered-simulation-and-casting.md)
- [Mode tool](../../docs/tools/mode.md), [Agent hub](../../docs/agent-hub.md), [Rooms](../../docs/rooms.md), [Agent modes](../../docs/agent-modes.md)
