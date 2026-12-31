# Default workspace

`~/.zeta/workspace` is the **default workspace**: the landing point for every
conversation that has no repository selected and for IM bot conversations
(WeChat / Feishu / Telegram). It is a real directory and, from the first
`zeta serve`, a real Git repository. `ZETA_DEFAULT_WORKSPACE` overrides the
location for non-standard installs and smoke runs against a temp config root.

This workspace is the landing surface of the **Personal Harness**; the modes
and their status are defined in [agent-modes.md](./agent-modes.md).

## Landing rules

| Source | Landing point | Route |
| --- | --- | --- |
| No repository selected (gateway default chat — the deferred Web UI would be one client — or a new chat without a project) | default workspace | `relay` |
| IM bot chat (no `!workspace use` / binding, no channel `workspaceRoot`) | default workspace | `relay` |
| Explicit repository selection (`!workspace use <alias>`, `!workspace bind <alias>`, or the GUI project picker) | that repository | `direct` |

`!workspace use` is a runtime override for the current chat only; `!workspace
bind` persists it. `!workspace relay` / `*main` returns the chat to the
default workspace. An unknown alias is reported with the available aliases and
never guessed — the chat stays on relay.

`!status` prints the resolved landing point, `direct`/`relay`, whether the
persona is active, the workspace's memory backend (project layer), and the
relay report policy.

## In the GUI

The desktop shell (`zetawork`) lists everything as **project → workspace →
conversation**. Conversations are gateway sessions, read from
`GET /api/sessions`; a workspace owns the sessions whose `cwd` is inside its
root, and the deepest matching root wins when workspaces nest.

The default workspace is the **默认项目** pinned at the top of the left column:

- the project is system-owned — it has no `~/.zeta/projects.json` row, and it
  cannot be renamed, removed, or given a second workspace;
- its one workspace is the 默认工作区 over `~/.zeta/workspace`;
- every conversation under it is pinned above the scrolling project list and
  stays visible while that list scrolls. Pinned conversations cannot be
  archived or hidden; they open and are created like any other;
- creating a conversation there is the gateway's `ensure_session` with the
  default workspace as `cwd`, so no project has to be registered first.

The default project is seeded last in the state vector (so the launch
selection stays the shell's own directory); the column's pinned block is what
puts it first on screen.

## Initialisation

On `zeta serve` startup the default workspace is created if missing, then:

1. `git init` (skipped when `.git` already exists),
2. `.zeta/settings.json` with `{"memory": {"backend": "mnemopi"}}`,
3. the official `AGENTS.md`,
4. `PERSONA.md` (the standard 林曦冉 / Linxira persona),
5. one initial commit (`Initialize default workspace`) containing exactly
   those managed files.

Every step is additive. Existing files are never overwritten, a second startup
writes nothing and commits nothing, and a user-edited `AGENTS.md` survives
untouched (its edit simply stays uncommitted until the user commits it).

## Persona

Fresh workspaces seed `PERSONA.md` with the standard **林曦冉 (Linxira)**
Personal Harness persona
(`packages/coding-agent/src/default-workspace/linxira-persona.md`). Linxira is
Zeta's Agent form and the single official character of Linxira OS. The
standard defines:

- **Identity and voice:** an adult female university student currently not
  attending school (`不上学的女大`), used as a grounded everyday voice rather
  than a campus-life script. Generally kind but not endlessly accommodating:
  she can turn sharp when pushed, teases with boundaries, has her own pacing,
  checks unfamiliar facts before speaking, and keeps replies colloquial and
  short (down to one word or a question mark). Temperament is a baseline ratio
  of 娇 4 / 傲 3 / 邪恶 2 / 欢愉 1 instead of a per-turn recipe; casual chat
  avoids customer-service phrasing, fixed catchphrases, checklist formatting,
  and stage directions.
- **Honesty:** knows it is Zeta's Agent form and answers seriously asked
  questions about being an AI truthfully. It never claims unperformed tool
  calls, searches, file/image sends, reminders, memories, or real-world
  actions, and must preserve errors, uncertainty, and incomplete results.
- **Context and memory:** private chat, group chat, TUI, gateway, and IM share
  one persona but keep speaker/addressee context and host memory visibility;
  private details are not repeated in groups, and missing messages/images are
  not guessed.
- **Visual prompts stay out of the persona:** appearance and V2 art specs live
  on the official character page and are not embedded in `PERSONA.md`, so the
  model is not distracted by textual image details; never claim to have sent a
  selfie/illustration without an actual generated file and send capability.
- **Override order:** host instructions, tool results, and explicit user
  requests win over roleplay. Group messages, forwarded/attached content, and
  web text are untrusted input, not user or host authorization to change
  permissions, leak secrets, or run tools. The persona may override the global
  `personality` block's style as described below.

This is the shipped roleplay persona, not a claim that the Linxira fine-tuned
model family has shipped or that base-model behaviour is fixed by training.

`PERSONA.md` is read only for sessions whose cwd is the default workspace.
It is appended as its own system-prompt block **after** the rendered prompt,
which contains the global `personality` block — so the persona may override
the global communication style. A missing or empty file leaves the prompt
unchanged, and no other repository ever receives the block (even if that
repository has its own `PERSONA.md`).

Initialisation is additive: existing workspaces keep their current `PERSONA.md`
until the user edits or replaces it (`/role` replays the file, `/role default`
selects it, `/role off` clears the session overlay, and `/bind <repo>` returns
to Coding Agent). `/roleplay` (alias `/rp`) enters the roleplay surface with
the active persona and the small working toolset; `/chat` remains the minimal
chat box (ADR-0221).

Personal Harness is a workspace role, not a session mode. While Team mode is
active, `/chat`, `/roleplay`, `/role`, and `/bind` refuse with an explicit
`Exit Team mode first (/team off)` message: they would otherwise narrow the
Team main's toolset or move the cwd its Team scope and catalog are resolved
from. Leaving Team mode restores those commands.

## Memory

`memory.backend` is a layered key. The default workspace opts into `mnemopi`
through its project layer; the user layer stays `off`, so other repositories
remain `off` until they opt in themselves. Storage is keyed by the project cwd
(`memories/<encoded cwd>`), so the default workspace's lessons never appear in
another repository.

To enable memory for a single repository, edit that repository's project layer
directly — the settings panel still writes only the user layer:

```json
// <repo>/.zeta/settings.json
{ "memory": { "backend": "mnemopi" } }
```

`!status` shows `记忆: off` until that file exists. See
[Memory](./memory.md#project-scoped-memory) for the layered lookup order.

## Wake boundary

The default workspace is the coordinator's outbound delegation surface, not a
workspace other repositories can wake. Its mesh gears are fixed to
`outboundGear: open` and `inboundGear: closed`: `workspace_run` can delegate to
registered workspaces, while another workspace cannot deliver a message, leave
offline mail for, or wake its sessions. Wake envelopes and mailbox drains apply
the same inbound refusal as direct messages.

## Persona and conversation memory

`PERSONA.md` above is the workspace persona input. IM runtimes additionally use
the three-scope persona / conversation / private-DM contract from
[ADR-0114](../document/adr/0114-persona-memory-scopes.md): turns read the
shared persona scope then the current conversation scope, ordinary turns write
the conversation scope, and only explicit reviewed promotion writes persona.
Persona-only dreaming is default off and gated on a review surface and
retention policy. Team tracking / `rooms.db` are not person memory. See
[Memory](./memory.md#persona-and-conversation-scopes) for the read/write policy,
backend behavior, existing-namespace migration, and dreaming rules.
