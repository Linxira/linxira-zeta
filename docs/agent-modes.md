# Agent modes, workspaces, and IM routing

Project and personal roles share one runtime. Their ownership and tool policy
differ:

| Mode | Starting point | Owns |
| --- | --- | --- |
| **Coding Agent** | A project directory (the session cwd) | That project's code, tools, and project state |
| **Personal Harness** | The kept default workspace | The person's conversations; a project only when explicitly bound |
| **Team mode** (**OFFICIAL/PARTIAL**) | A project main-agent session (`/team`) | Vibe-backed workers with stable module roles and session-scoped tracking |

A mode is a product role, not a separate engine. A session, a workspace, a
chat binding, and a relay are distinct concepts within these roles; this page
defines them so they are not used interchangeably. The canonical repository
status table is [Product status](../rep-docs/product.md#product-status).

> Status labels on this page: **IMPLEMENTED** means the behavior ships in
> `zetacode` today. **PARTIAL** means some pieces ship and the missing ones are
> named; in the canonical table this is **OFFICIAL/PARTIAL**, not a prototype.
> **PLANNED** means no shipped behavior yet — the text describes the target
> only, never current behavior.

## Plan and Goal workflows

`/plan` (parallel, default) and `/plan-ultra` are builtin slash commands with a
shared entry handler across TUI, ACP/RPC, the `serve` gateway and IM request
prefixes; a task becomes the plan objective, and `goal` mode starts on approval
with `origin: "plan"`, shown as `Plan → Goal` in the status bar and Pages Hub.
`mode` (`workflow: parallel|iterative|ultra`) and the `mode` tool remain the
session/agent entry points; details and the five-column workflow difference
table are in [plan-approval.md](./plan-approval.md).

## Naming glossary

- **Team mode** — Vibe-backed main/worker coordination entered with `/team`; currently partial. See [Vibe and Team mode](./vibe-mode.md).
- **Team Hub** — `/team hub` reads the active source-bound main, Vibe workers and durable mesh rooms.
- **Vibe mode** — director mode over persistent worker sessions (`/vibe`).
- **Super Agent** — Vibe mode's director metaphor; not a legacy PM role.
- **TIM** — also names the planned Tencent IM adapter. In spoken Team requirements, “TIM” means Team; no `/tim` command is registered.

## Status at a glance

| Area | Status | What exists now |
| --- | --- | --- |
| Coding Agent | **OFFICIAL/IMPLEMENTED** | Project cwd, normal coding prompt, existing tools and session behavior |
| Personal Harness | **OFFICIAL/PARTIAL** | Kept default workspace, `PERSONA.md`, project-scoped memory, relay + bot sessions, IM hosting, and persisted `remote.imBindings` targets for eligible main/direct long-term child agents; first-class names/aliases for several personal main agents and binding-scoped mobile views are incomplete |
| Team mode | **OFFICIAL/PARTIAL** | `/team [on|off]`, module workers, private scratch, session tracking, Team/mains rooms, explicit IM forwarding, persistent TUI Hub and headless text projection exist; `startup.teamMode` (default `off`, recommended Team in the fresh-profile setup scene) can enter Team on fresh interactive startup, and `/team init` bootstraps a fresh project's `.zeta/team.json`; entry-time tracking skeleton and canonical summary/revision/hash remain incomplete. The Work Studio Team page is retired ([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)) |
| Workspace, main agent, relay | **IMPLEMENTED** | Workspace container, top-level sessions, `agent://` messaging, relay fallback |
| External binding | **IMPLEMENTED** | Runtime chat → agent (`!agent use`) and persisted `remote.imBindings` targeting a workspace/bot session, main agent, or direct long-term child agent ship; binding-scoped mobile views remain planned |
| Session origin | **IMPLEMENTED** | Optional `origin` header (`im` + channel/chat/bot session/agent/binding/workspace alias); absent means `local`; legacy `relay` / `bot` / `draft` tags remain the fallback |
| IM visibility in local lists | **IMPLEMENTED** (local surfaces) / **PLANNED** (binding-scoped mobile) | History, the resume picker, and `history.list` hide IM conversations by default behind an explicit IM / Bot filter; alias labels replace absolute cwds. The retired Work Studio History view is not a current surface. A mobile client scoped to one binding is planned |
| Context rotation | **PARTIAL** | A committed compaction starts a new JSONL sibling linked by `continuationOf`; JSONL is still not size-capped; `/handoff` summarizes in place; `/rotate` plus archive-and-link is planned |
| Board and calendar tools | **IMPLEMENTED** | Both are built-in and project-scoped; subagents receive them only by explicit profile opt-in. No current calendar UI or gateway calendar route |

The bundled read-only `teacher` task agent is available in ordinary mode
(`task` with `agent: "teacher"`); its default model reuses `@advisor` and then
`@smol`, and Team's `teacher` role/persona template reuses the same contract.
`teacher` is also a member of the ordinary default agent set, so the Vibe and
Team **默认** groups carry it as a mode-specific copy; the unrestricted default
spawn agent stays `task`, and user-created groups keep their explicit memberships.
Team main tool access remains coordinator-first; owners may explicitly grant
extra built-in tools through `/team main tools add|remove|set|reset`, persisted
as `policy.mainTools` in `.zeta/team.json` and applied to the active Team main.

## 1. Runtime roles

### Coding Agent — OFFICIAL/IMPLEMENTED

The Coding Agent is the existing repository-bound behavior.

- It starts in a project directory: `zetacode` launched in a repository, an
  attached session whose workspace is that repository, or a gateway session
  created with that project as `cwd`.
- The session cwd is the project root. File tools resolve there, git actions
  apply to it, and the coding prompt is the normal one.
- It owns the project it runs in: code, tests, and the project-scoped `board`
  and `calendar` stores.
- Nothing has to be registered for it, and no mode switch is required. A
  project is selected by cwd, not by a chat binding.

### Personal Harness — OFFICIAL/PARTIAL

The Personal Harness is for a person rather than a repository.

- The default workspace is kept. `~/.zeta/workspace` (or
  `ZETA_DEFAULT_WORKSPACE`) is the landing point for conversations with no
  project; it is a real Git-backed directory with `AGENTS.md`, `PERSONA.md`
  (the standard 林曦冉 / Linxira Personal Harness persona), and project-scoped
  memory. See [default-workspace.md](./default-workspace.md).
- It does not own a project. A session stays in the default workspace unless
  it is explicitly bound to a repository; a bound session then runs with that
  repository's cwd and lives under its session directory.
- **Surfaces (ADR-0216):** these are workspace-role surfaces, not new `ModeId`s
  or new stores.
  - `/chat [message]` — enter the chat box: general conversation system prompt
    (no coding/engineering rules or project context), tool whitelist
    `web_search` + optional `read` (+ `present` when `present.enabled`), while
    keeping SVG/embeds, attachments and multimodal input. Other tools are
    disabled through a runtime `tools.disabled` override and restored on exit;
    a user-disabled tool stays disabled.
  - `/roleplay [message]` (alias `/rp`) — enter the roleplay surface: the same
    general conversation prompt with the active role/persona, keeping the small
    working toolset `web_search`, `read`, `write`, `edit`, `bash`, `eval`
    (+ `present` when enabled) and any already-enabled host channel tools
    (`channel_send`, `workspace_run`, `im_control`). `task`, `glob`, `grep`,
    `find`, `wait`, `todo`, and `ask` stay disabled; `tools.disabled` stays
    absolute. Leaving, `/chat`, or `/bind` restores the previous tools/prompt.
    It adds no `ModeId` or storage (ADR-0221).
  - `/role [name|default|off]` (alias `/persona`) — with no argument, report
    the active role and `PERSONA.md` content; `default` uses
    `<workspace>/PERSONA.md`; `off` clears the override; a Team persona id/role
    reuses that enabled Team persona's instructions read-only (main-only
    personas refused); a markdown file path loads that file. Role switching
    changes only this session's in-memory prompt overlay and is isolated from
    Team workers and other sessions.
  - `/bind <repo>` — validate an existing repository directory, reuse the
    session cwd switch/rescope path (rollback on failure), leave chat, clear
    the role overlay, and return to Coding Agent. Without a binding the session
    stays in the default workspace.
  - `/im bind` (alias `/channels bind`) — quick-bind an IM chat to an eligible
    main or direct long-term child conversation over the persisted
    `remote.imBindings` API. Bare `/im bind` lists the eligible conversations,
    instances and profiles; `--chat <chat-id>` with optional
    `--conversation <id|name|#n>`, `--agent <id|name>`, `--instance <id>`,
    `--profile <id>` and `--role answer|mention|observe` binds or updates the
    matching entrance in place. Bare `/im` / `/channels` still opens the full
    IM runtime settings page. See [channels.md](./channels.md).
- The personal/chatbox surface keeps optional computer control through the
  `computer` Eval prelude (`computer.enabled`, off by default; see
  [computer-use.md](./computer-use.md)) when not narrowed by `/chat`.
- **Team boundary:** Personal Harness surfaces never run while Team mode owns
  the session. `/chat`, `/roleplay`, `/role`, and `/bind` refuse with
  `Exit Team mode first (/team off)`; they would otherwise strip the Team
  main's tools or move the cwd its Team scope/catalog is resolved from. Entering
  Team mode does not enable these surfaces, and leaving it restores them.
- It is designed to host several main agents at once. Each main agent has its
  own session, transcript, and mailbox, and may be reached through a different
  external chat. The relay plus bot sessions already coexist this way in the
  default workspace; persisted `remote.imBindings` can target eligible main or
  direct long-term child conversations. First-class names/aliases for several
  personal main agents and binding-scoped mobile views are not complete.
- Remote IM channels bind to an agent (through its workspace or bot session);
  channels are not a property of the default workspace.

**Missing today:** first-class names/aliases for several personal agents, one
uniform personal-surface presentation, and binding-scoped mobile views.
Persisted channel+chat binding to an eligible main or direct long-term child
agent already exists through `remote.imBindings`. Do not describe a Personal
Harness as owning a repository unless it was explicitly bound.

## 2. Concepts

### Workspace — the container

A **workspace** is a directory registered with Zeta. It is the container that
sessions and agents belong to, and it is the addressable unit on the mesh.

- Identity: `sha1(realpath(workspaceRoot))[:12]`. A workspace alias (from
  `web.yml` `workspaces`, or advertised by a live process) and its directory
  basename are display/addressing aids, not identity.
- A workspace owns the sessions whose cwd is inside its root; the deepest
  matching root wins when workspaces nest.
- A workspace is not a session, not a chat, and not a project record. One
  workspace can host many sessions and several main agents.

### Main agent — the top-level owner

A **main agent** is the top-level agent of a session. It is the agent the user
talks to, and it owns:

- its session and transcript;
- its mailbox (the same per-agent inbox used by `agent://<id>` and the mesh);
- its active tools and mode.

Several top-level sessions may exist in one process or workspace; each
additional one owns a distinct agent id (its session id) instead of displacing
the first. `agent://main` (any case) addresses the caller's workspace main; a
caller that is itself that main receives a self-send error.

A main agent is not a subagent and not a channel bot account. The relay and
each bot session are main agents in this sense.

In the Personal Agent model, a main agent is also the **stream owner and
policy owner**: it owns the Personal Agent identity, senses policy,
stream/source bindings, consent, and visibility policy, and is the default
consumer of host-admitted ambient stream events. A stream event reaching main
is host-routed observation, not a subagent message: it creates no reporting
line, grants no tools/authority, and is not an `agent://` chat message. A
roleplay child or ordinary subagent does not inherit main stream ownership.
See [ADR-0241](../document/adr/0241-personal-agent-ambient-streams-and-main-agent-definition.md).

### Personal-agent ambient streams ("无感")

“无感” is **passive perception within the five-sense model**: the host admits,
bounds, dedupes, and persists stream events for a Personal Agent, feeds them
through perception points/layers, and lets the main agent observe them later
without waking a model turn, without requiring the originating subagent/plugin
to contact main, and without requiring plugin installation for internal custom
perception layers. It is separate from the basic-mode master partial sense
exemption in
[ADR-0232](../document/adr/0232-personal-agent-modes-senses-autonomy-and-operational-db.md).

- Categories: `inbound` (existing external-source messages), `outbound`
  (outbound/action observations), `game` (game action/state/outcome), and
  `selfWork` (self-initiated code/research: started/progress/artifact/
  completed/failed).
- **Perception points and custom layers:** the host supports an open-ended
  registry of layers/segments and perception points with typed custom fields.
  Layers may come from installed plugins (`source: "plugin"`) or internal
  temporary definitions (`source: "internal"`) created by the owner/main agent
  through the host API or `.zeta/personal-agent.json`; internal layers do not
  require a plugin. Host caps count/size/TTL, validates fields, records
  provenance/audit, and never executes plugin/model code in the evaluator.
- A perception point targets one of the five senses (`energy`, `patience`,
  `curiosity`, `social`, `mood`) or `none` for observe-only; passive events
  may apply deterministic, audited sense deltas when configured, or remain
  observation-only. No fake telemetry; the model cannot directly write sense
  values.
- Installed persisted plugins declare streams and own I/O/normalization; the
  host owns admission, dedupe, bounds, provenance, persistence
  (`personal_agent.db`), and routing. No second scheduler, event bus, or
  database.
- Default visibility is `observe` (persist, no model turn); `wake` is explicit
  owner/UI policy; `ignore` drops the event. Addressed/active turns and
  autonomous/proactive sends follow ADR-0232; passive perception follows the
  deterministic perception point/layer rules.
- A subagent doing self-initiated work keeps its normal task result/yield
  contract; stream events are emitted in addition, not instead of, that result.
  It normally does not message main.
- Runtime status: definition accepted in ADR-0241; the host perception
  layer/point engine and `personal-agent.db` perception/senses tables are
  implemented in `packages/coding-agent/src/personal-agent/perception*.ts`
  (P1 sub-slice); plugin stream manifest/API, `personal_stream_events`, and
  wake/visibility policy remain planned. Only the message-shaped
  `personal_ingress` store existed before this slice.

### Subagent

A **subagent** is a child agent spawned by `task`, Vibe, or an eval
`agent()`/`workpool()` call. It has its own session and tools, but:

- parent-child ownership controls its lifecycle and result collection;
- it may message visible same-workspace peers, including sibling subagents;
- it may message agents in another workspace when the mesh is enabled and both
  workspace gears allow the call;
- it cannot broadcast;
- it never receives IM/channel tools (`channel_send`, `workspace_run`,
  `im_control`). A first-level Team persona may receive `plugin_manager` for
  its own scoped development pack; nested or unbound workers cannot manage
  plugins, and installed-plugin changes remain a main-agent or user action.

### External binding — channel + chat → target

An **external binding** is a route from one external conversation to one
target. It is not a workspace registration and it grants no permissions.

- The current persisted form is an `ImBinding` row in `web.yml`
  `remote.imBindings` (with `remote.botSessions` for bot transcripts; legacy
  `remote.sessionMappings` and WeChat peer tokens remain readable). It survives
  restarts. An eligible `sessionId` is `relay`, a bot-session id, a main agent
  id, or a direct long-term child agent id.
- Runtime overrides sit above it: `!workspace use <alias>` / `*<alias>` for
  the current chat, and `!agent use <id>` for the current chat. Runtime
  overrides do not persist.
- A channel can also have a default workspace (`channels.<id>.workspaceRoot`),
  which is consulted after the per-chat bindings.
- The session origin records `{ channel, chatId, agentId, bindingId,
  workspaceAlias }` when known. Persisted bindings can target an eligible main
  agent or direct long-term child via `sessionId`; `!agent use` is a
  runtime-only main-agent override and does not persist.

### Session origin — local vs `im`

**Session origin** records where a conversation came from. It is a stamp on an
ordinary session, not a second store and not a new session type: an IM
conversation is still a normal transcript with the normal agent.

- `local` (absent stamp) — a personal conversation: coding, default
  workspace, or any session the user opened directly.
- `im` — a conversation that arrived through an external channel.
- The stamp is optional and additive. Older transcripts carry none; readers
  fall back to the `relay` / `bot` / `draft` tag in `web.yml`.
- Its shape is
  `{ kind: "im", channel?, chatId?, agentId?, bindingId?, botSessionId?,
  workspaceAlias? }`. `agentId` and `bindingId` are reserved for a default
  workspace that hosts several main agents; a mobile client scoped to one
  binding filters by them.
- A malformed origin reads as absent, so it can never hide a personal session.
- For an IM row, display the workspace alias, else `IM · <channel>`, else a
  generic IM/default-workspace label. Do not print the absolute host path.

Status: **IMPLEMENTED** for the header, the fallback tag path, the local
list filters, and persisted main/direct-long-term-child bindings. Serving a
binding-scoped mobile view is **PLANNED**.

### Relay — the fallback, only when unbound

The **relay** is the default workspace's coordinator main agent (session name
"Zeta Bot (Relay)", tag `relay`). It is the shared fallback for a chat that has
no binding.

- It has a persistent transcript and is registered in `web.yml`; it cannot be
  deleted or rebound to a project.
- It is the fallback **only** when no binding matched. It is not a fallback
  for a binding that failed to open: an explicit project or agent binding that
  cannot be resolved answers with an error and candidates, rather than letting
  the default workspace answer for a repository it does not own.
- It may delegate across registered workspaces with `workspace_run`; a
  project-bound bot session may delegate only within its own project.

## 3. Visibility in personal lists

The rule:

- Local personal surfaces — History, the TUI resume picker, and `history.list`
  — show personal (`local`) conversations by default. IM/relay/bot
  conversations appear only through an explicit **IM / Bot** group or filter.
  The retired Work Studio sidebar/History are not current surfaces
  ([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).
- A mobile/external client scoped to one binding shows only that binding's
  chat; it does not browse the machine's other conversations.
- An IM row is labelled by workspace alias or `IM · <channel>`, never an
  absolute filesystem path.

Status: **IMPLEMENTED** for the local surfaces. The origin stamp drives the
default filter, with the `relay` / `bot` / `draft` tag as the fallback for
IM transcripts written before it existed; `history.list`, the resume listing
and `buildResumeDirectory` take the same `includeIm` opt-in. **PLANNED:** a
mobile client scoped to one binding, which filters on the origin's `agentId` /
`bindingId`.

## 4. Board and calendar

Both are built-in tools, not plugins, and both are project-scoped. Neither one
turns a session into a manager; they are project state any top-level session in
the project may use.

| Tool | Store | Scope | Subagents |
| --- | --- | --- | --- |
| `board` | `<project>/.zeta/board/*.md` | Project root = session root; no `cwd`/path parameter | Only when the agent profile's `tools:` names `board` |
| `calendar` | `<project>/.zeta/calendar/events/*.json` | Project root = session root; no `cwd`/path parameter | Only when the agent profile's `tools:` names `calendar` |

- Top-level sessions receive both by default. A subagent never inherits them
  implicitly; the profile must opt in.
- The board is the user's long-lived task layer, separate from the agent's
  per-session `todo`. See [board.md](./board.md) and
  [tools/board.md](./tools/board.md).
- The calendar is file-backed event storage with list/get/create/update/delete;
  see [tools/calendar.md](./tools/calendar.md).
- The current product has **no calendar UI and no gateway calendar route**;
  calendar access is the built-in tool only. The retired web app's read-only
  Calendar tab is not built or shipped. Having the board and calendar tools
  does not make either one Team mode.

## 5. IM routing rules

- **One agent, many channels.** Several `(channel, chat)` rows may target the
  same relay or bot session. A chat is the unit that is bound, not a channel.
- **Several agents in the default workspace.** The relay and bot sessions
  coexist there as independent top-level sessions, each with its own
  transcript and mailbox.
- **No silent default-workspace fallback.** An unbound chat falls to the relay
  (the default workspace). An explicit binding that cannot open is an error
  with candidates; it never silently answers as the default workspace.
- **Project-bound bots stay in their project.** A bot session bound to a
  project runs in that repository, and its `workspace_run` delegation is
  limited to that project. Cross-project access is refused. The relay keeps
  its documented cross-repo role.
- **Precedence** (detailed command surface in
  [remote-workspaces.md](./remote-workspaces.md)): runtime `!agent use` →
  runtime `!workspace use` / `*<alias>` → active bot session → persisted
  per-chat binding → channel default workspace → relay.

## 6. Context rotation

The session JSONL is the durable conversation record, and it is deliberately
not size-capped.

- Normal turns append. Some maintenance (indexed storage) rewrites the file
  atomically, but no rewrite exists to enforce a size cap. Individual oversized
  strings are truncated at persistence with an explicit marker
  (signed/encrypted provider blocks stay byte-exact), and images/artifacts are
  externalized to the blob store. The transcript itself is never silently
  shortened to fit a size limit.
- **Compaction** (`/compact`, automatic context management) and **`/handoff`**
  summarize older context *in place* and continue the same session. `/handoff`
  is **IMPLEMENTED**; it is not rotation and it does not start a new file.
- **`/rotate` is PLANNED.** Target: an explicit operation that writes a
  summary plus a continuation into a new transcript, archives the old one, and
  links the two. It must be operator-triggered; no background task may delete
  or rewrite a transcript to make it smaller.
- `zetacode gc` is separate storage maintenance (blobs, cold-session archive,
  one-shot subagent transcripts, compression, stale state). It requires
  `--apply` for destructive phases and is not a context-rotation mechanism.

Status: **PARTIAL**. A committed compaction segments the transcript into a
new sibling file (the old file stays; `continuationOf` links them). There is
still no size-based `/rotate` command; the no-silent-deletion guarantee and
in-place `/handoff` remain.

## 7. Execution policies, Advisor, and `/review`

These execution policies and helpers have separate responsibilities:

- **Vibe** is a worker execution policy. It turns the top-level session into a
  director whose toolset is reduced to `read`, optional `todo`, and the
  worker-control tools; the work happens in persistent `fast`/`good` worker
  sessions. It is not a workspace mode and does not own a project. See
  [vibe-mode.md](./vibe-mode.md).
- **Advisor** is a passive second model. It reviews transcript deltas with its
  own read-oriented tools and injects advice; it cannot approve actions, be
  messaged, revived, or killed. See [advisor-watchdog.md](./advisor-watchdog.md).
- **`/review`** is a separate code-review command. It builds a review prompt
  and returns it to the main session, which spawns the `reviewer` task agent.
  It is neither Vibe nor Advisor. See
  [slash-command-internals.md](./slash-command-internals.md).
- **`/strategy`** is a prompt-only discipline layer (`review`, `qa`, `speed`,
  `delete-half`, `gremlin`). It does not add tools or replace `/review`/`/green`.
  See [strategy-mode.md](./strategy-mode.md).

A Coding Agent and a Personal Harness may run Vibe, Team, or an Advisor without
changing their base role. Team mode and Vibe mode remain mutually exclusive.

## Related

- [agent-mesh.md](./agent-mesh.md) — cross-process workspace/agent addressing
  and the IM `!agent` commands.
- [agent-hub.md](./agent-hub.md) — live subagent roster, transcripts, and
  steering.
- [channels.md](./channels.md) — CLI hosting, login, and channel configuration.
- [remote-workspaces.md](./remote-workspaces.md) — `!workspace` / `!session`
  grammar, relay delegation, and remote access.
- [default-workspace.md](./default-workspace.md) — default workspace
  initialization, persona, and memory.
- [session.md](./session.md) — transcript storage and persistence guarantees.
