# 0222. Team subrooms, ordered simulation rounds, big-room switch, and model casting

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner
- **Links:** [ADR-0038](0038-two-lane-agent-hierarchy.md), [ADR-0091](0091-team-agent-roles-and-coordinator.md), [ADR-0092](0092-team-identity-layers.md), [ADR-0093](0093-team-message-delivery.md), [ADR-0112](0112-peer-main-sessions-no-pm-leader.md), [ADR-0143](0143-leader-room.md), [Rooms](../../docs/rooms.md), [Team Hub](../../docs/team-hub.md), [Vibe and Team mode](../../docs/vibe-mode.md), [Team rooms](../../packages/coding-agent/src/vibe/team-rooms.ts), [Local room tools](../../packages/coding-agent/src/tools/local-rooms.ts)

## Context

Team mode currently has one reserved `team` room containing the main and every
direct first-level worker, plus `mains` and optional 3–5-main `leader` rooms.
That single room is the right default: it is simple, auditable, and lets workers
coordinate with `@mentions` or direct peer messages without another layer.

Larger or non-coding Team scenarios need more structure:

- Debate/theatre/simulation casts where the main schedules ordered speaking
  turns (for example A1→A2→A3→A4→B1→B2→B3→B4), with different models and
  personas playing different characters.
- Circles/groups that coordinate privately without paging the whole Team, each
  optionally with a functional circle coordinator label.
- Grouped simulations where the big Team room should be turned off so circles
  do not leak into one global chat.
- A warning-free default path: the owner must not be pressured to create
  subrooms for ordinary small Teams.

The existing RoomLog/RoomService/RoomDeliveryCoordinator and IrcBus/mesh already
provide durable ordered logs, reference-only delivery, round targets and
membership scoping. Role/persona/model casting also already exists in the Team
catalog (`role.put` `model`/`thinking`), `persona_manage`, and `vibe_spawn`
`persona`/`model`/`thinking` with `vibe_configure`.

## Decision

1. **Default remains one big Team room.** `team` is still created with the main
   and all direct first-level workers. No subrooms are auto-created.
2. **Recommend subrooms only above 20 direct first-level workers.**
   `TEAM_SUBROOM_RECOMMEND_THRESHOLD = 20`; `subroom.list` and the snapshot
   expose a recommendation message when the direct worker count is **>20**
   (21+). At or below 20 the owner must not proactively recommend subrooms;
   an explicit user request may still create one. A recommendation never
   creates rooms; the owner proposes a grouping and waits for user confirmation.
3. **Team subrooms reuse the existing room infrastructure.** Reserved ids are
   `sub_<teamKey>_<slug>`; they use `rooms.db` (`kind = "main"`), the existing
   member/event/round/cursor tables, and the same IrcBus/mesh transport.
   Membership is the Team owner plus an ordered subset of active direct
   first-level workers; nested descendants and foreign agents are rejected.
   Team exit and worker sync revoke stale membership and stop open rounds.
   Reference-only notifications keep bodies in `rooms.db`; explicit
   `local_room_read`/`post`/`reply` operate on subrooms as members. Messages do
   not forward across rooms automatically.
4. **Subroom routing is scoped to the circle.** Mentions target matching
   subroom members; an unmentioned worker post notifies the other subroom
   workers (the owner observes without being paged); a reply without a mention
   routes back to the replied sender; an owner post defaults to the subroom's
   workers. An optional `lead` is a functional coordinator label inside the
   circle only — no rank, authority, extra tools, or spawn rights (ADR-0112).
5. **Ordered speaking rounds are message delivery, not a scheduler.**
   `team_config { op: "subroom.round.start", subroom, prompt, order? }` appends
   a trigger event and a **serial** room round with targets in the supplied
   order (default: subroom worker order). The coordinator notifies only the
   current speaker with a reference carrying `roundId`; that worker's
   `local_room_reply` with the `roundId` marks its target replied and advances
   to the next pending speaker. `subroom.round.stop` stops the round. This adds
   no timers, task scheduler, transcript store, or second transport; it is
   functional coordination for one user-confirmed group/round (ADR-0091/0112).
6. **Big-room switch.** `team_config { op: "team.room", enabled }` lets the
   owner disable the big `team` room for grouped simulations. Disabling stops
   open Team-room notification rounds, blocks writes to the big room, and
   hides/denies it to workers while the owner retains read/audit access;
   subrooms keep working. Re-enabling restores normal access.
7. **Casting uses existing configuration.** Roles (`team_config role.put`
   `model`/`thinking`, `write: false` for stage roles), personas
   (`persona_manage` model/thinking/instructions), `vibe_spawn` (`persona`,
   `model`, `thinking`) and `vibe_configure` remain the single source of model
   and identity configuration. Non-code role-play uses a `docs`/`dir` project
   scope as the stage instead of adding a cast store or fake repository. The
   owner orchestrates circles and ordered rounds from the Team main; workers
   never receive `team_config`.
8. **Surfaces.** Agent-facing operations live on the existing lead-only
   `team_config` tool (no new tool name or profile); worker messaging continues
   through `local_room_read`/`post`/`reply` with subroom ids discovered from
   `local_room_read` (no roomId lists only caller-visible rooms). `snapshot`
   includes `subrooms`, `subroomRecommendation`, and `teamRoomEnabled`.

## Consequences

- Ordinary Teams keep the single-room default and pay no extra coordination
  overhead; large Teams (>20 direct workers) get an explicit, user-confirmed
  grouping recommendation.
- Workers coordinate in scoped circles, debates can run an exact speaker order,
  and grouped simulations can silence the global chat without losing history.
- Subrooms share the rooms database and fail/cleanup rules with Team rooms;
  there is no additional scheduler, queue, or transcript store.
- The room contract grows: subroom ids are reserved Team ids, round target
  ordering is insertion/speaker order, and `local_room_*` must respect read vs
  write access to a disabled big room.
- Model/persona casting stays auditable through existing role/persona/worker
  configuration; non-code stages still need a Team project scope.

## Alternatives

- **Auto-create subrooms above 20 workers.** Rejected: automatic group design
  is brittle and noisy; the owner proposes groups and the user confirms.
- **Always recommend subrooms.** Rejected: one big room is simpler and
  sufficient for typical Teams; the threshold keeps the default quiet.
- **Use generic local rooms instead of Team subrooms.** Rejected: generic rooms
  lack Team owner/session scope, reference-only notifications, direct-worker
  membership invariants, and coordinated cleanup on Team exit.
- **Use IrcBus/DMs for debates.** Rejected for ordered turns: DMs are pairwise,
  have no durable room log/round id, and cannot express a shared order; they
  remain the right tool for 1:1 side coordination.
- **Add a scheduled debate runner/timer.** Rejected: violates the no-second-
  scheduler rule and would duplicate async job/turn semantics; ordered delivery
  rounds plus main/host control are enough.

## Links

- [ADR-0038](0038-two-lane-agent-hierarchy.md), [ADR-0091](0091-team-agent-roles-and-coordinator.md), [ADR-0092](0092-team-identity-layers.md), [ADR-0093](0093-team-message-delivery.md), [ADR-0112](0112-peer-main-sessions-no-pm-leader.md), [ADR-0143](0143-leader-room.md)
- [Rooms](../../docs/rooms.md), [Team Hub](../../docs/team-hub.md), [Vibe and Team mode](../../docs/vibe-mode.md)
- [Team rooms](../../packages/coding-agent/src/vibe/team-rooms.ts), [Local room tools](../../packages/coding-agent/src/tools/local-rooms.ts), [Team config tool](../../packages/coding-agent/src/tools/team-config.ts), [Subroom tests](../../packages/coding-agent/test/team-subrooms.test.ts)

## Open points

- Viewing/navigating subrooms in the TUI Team Hub is follow-up; agents can
  discover and use them via `team_config subroom.list` and `local_room_*`, and
  `team_config subroom.list` surfaces the >20 recommendation.
- Role-play with no project at all still needs a catalog `docs`/`dir` stage
  scope; a scope-less read-only role is future work.
