# ACP server

`zetacode acp` exposes Zeta as an **Agent Client Protocol (ACP) server** over
stdio. Any ACP-capable editor/host can launch it as a normal child process and
drive a Zeta session without using the TUI.

ACP is the protocol boundary; it is not the in-process SDK. Use ACP when the
host is a separate process or language, and use the [SDK](./sdk.md) when you are
embedding Zeta in a Bun process.

## Quick start

```bash
# A host launches this as a stdio child; it prints no TUI.
zetacode acp --cwd /path/to/workspace
```

The host writes newline-delimited JSON-RPC to stdin and reads replies/events
from stdout. A minimal handshake is:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}
{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"/path/to/workspace","mcpServers":[]}}
{"jsonrpc":"2.0","id":3,"method":"session/prompt","params":{"sessionId":"<id>","prompt":[{"type":"text","text":"Summarize this repository"}]}}
```

The exact ACP request/response schema is owned by the upstream
[Agent Client Protocol](https://agentclientprotocol.com/) specification. Zeta
implements the ACP surface in `packages/coding-agent/src/modes/acp/`; the
stdio entry point is `zetacode acp`.

## Host mode vs standalone lifecycle

`zetacode acp` has two session-lifecycle modes, chosen at startup:

- **Host mode (default when `backend.enabled` is on, which is the default).**
  `initialize` connects the ACP server to the machine-wide Zeta host through the
  web gateway (starting/reusing it like an interactive launch). `session/new`,
  `session/load`, prompts, cancel, fork, model/thinking changes and tool calls
  run on the host; the host owns the transcript and session lifetime. Closing
  the ACP server does not end host-owned sessions; a host that cannot be
  started/answered or is incompatible is a startup failure, never a silent
  local fallback. Host sessions created by the ACP adapter carry the explicit
  dev-plugins capability,
  so the Main-agent `plugin_manager` dev lifecycle works there as in the TUI.
- **Local ACP lifecycle (`--standalone`, or `backend.enabled: false`).**
  The ACP process owns its sessions locally: `session/new` constructs an
  in-process `AgentSession`, and closing the ACP process ends that lifecycle.
  Local ACP sessions also enable the dev-plugin lifecycle. `session/load` only
  works when this process's local store can supply the session reference.

RPC mode (`--mode rpc`/`rpc-ui`) is separate and intentionally local: explicit
`--backend`/`--attach*` flags are rejected rather than half-implemented, so use
ACP when a protocol host should share backend-owned sessions.

## What is supported

- `initialize` and protocol negotiation
- `session/new`, session ids, and `session/load`/resume where the ACP client
  supplies the session reference
- prompt turns, streaming updates, cancellation, and session teardown
- model and thinking-level selection
- tool-call updates and `session/request_permission` (approval cards)
- slash commands and extension UI requests exposed by Zeta's ACP bridge
- plan review and elicitation bridges where the client advertises support

ACP is headless: there is no TUI composer, no terminal key handling, and no
local approval dialog. The client owns the UI; Zeta asks for permission through
ACP.

## Loading a session

`session/load` replays the transcript to the client as `session/update`
notifications before it answers: user and assistant text, thinking, and tool
calls (`tool_call`, then `tool_call_update` with the result) in transcript
order. In host mode the replayed transcript is the same context window the web
conversation shows (`GET /api/sessions/:id`), so a host-owned session opens
with its history instead of an empty transcript. Internal and synthetic
messages (developer reminders, agent-attributed steers, hidden custom
notices) are never replayed.

Replay is bounded at 2,000 messages per load, newest kept, so a pathological
transcript cannot hold the load request open indefinitely. The omission is not
silent: the client first receives one `user_message_chunk` stating how many
earlier messages were left out. `session/new` never replays, and
`session/resume` reconnects without replaying history — ACP resume semantics
assume the client still holds it.

## Permissions

An ACP client receives `session/request_permission` for tool calls that need a
grant. `tools.approvalMode: yolo` skips ordinary Zeta prompts, but destructive
operations and explicit prompt policies can still require a client grant. See
[Approval mode](./approval-mode.md#acp-sessions).

The ACP session uses the normal settings resolver:

```text
global ~/.zeta/agent/config.yml
  -> project config for the ACP cwd
  -> --config overlays
  -> runtime flags
```

Per-session approval policy is not a standard ACP `session/new` field. If a
host needs a different policy, launch a separate `zetacode acp` process with
`--approval-mode`, `--yolo`, or a `--config` overlay.

## Choosing a transport

| Surface | Use it for | Process/transport |
|---|---|---|
| SDK | Embed Zeta in a Bun process; direct state/event/tool access | in-process |
| ACP | Editor or third-party host; standard agent-client protocol | child process + stdio JSON-RPC |
| RPC | Long-lived host/backend control; sessions and gateway | WebSocket / gateway |
| Print | One-shot automation, scripts, CI | stdout |

The SDK, ACP, and RPC paths share the session/agent loop; they differ in the
transport and UI hooks. An ACP host does not need to understand Zeta's TUI or
TSP.

## Resume and ownership

A session created through `zetacode acp` is owned by that ACP process's
session store. Closing the process ends the host-owned session lifecycle;
`session/load`/resume only works when the ACP client supplies a valid session
reference and the backing store is available. Do not infer that an external
host's conversation history is Zeta history: a host may keep its own ACP
journal separate from `~/.zeta/agent/sessions`.

## Host integration

To make an external product list Zeta as an agent, the product needs its own
agent descriptor/catalog entry that launches:

```text
zetacode acp
```

Zeta cannot register itself into a closed host catalog from inside the ACP
process. Host-side adapters are separate work; the ACP server contract is the
stable boundary.

## External ACP agents

The reverse direction: Zeta Terminal's AI panel is itself an ACP **client**, and
it can drive both `zetacode` and external ACP agents from the catalog.

- **Catalog.** `terminal/pkg/acp/catalog.go` loads `agents.json` (Wave config
  directory, or `ZETACODE_AGENTS_JSON`), merging entries over the built-in
  catalog of Codex, Claude, OpenCode, Antigravity (official `agy` CLI), optional
  OMP, Pi, DeepSeek Harness, and managed CLIs OpenClaw, Hermes, MiniMax Code,
  Kimi Code, GitHub Copilot CLI and Grok Build (plus the bundled `zetacode`).
  Entries carry the explicit ACP command/args, auth methods, models, platforms,
  npm package/flags/registry or official installer URLs, and secretstore env
  references. Managed-CLI entries are installable in Settings → Agents but have
  no verified ACP command and are hidden from ACP panel pickers. ORCA and CC
  Switch are host managers, not agents. Implicit package runners (`npx`, `pnpx`,
  `bunx`, `yarn`, `pnpm`) are rejected. Gemini CLI, WorkBuddy, ZCode, CodeBuddy
  and Qoder are intentionally excluded from the default catalog.
- **Auth handshake.** The client negotiates from `initialize.authMethods`
  (requested → entry default/preferences → first advertised) and skips
  `authenticate` entirely when no methods are advertised. When neither
  credential env nor an explicit auth method is present, it tries the adapter's
  stored login first and authenticates/retries only on `auth_required`.
  `clientCapabilities` remains empty `{}` (ADR-0126 boundary).
- **Private env.** `BuildPrivateAgentEnv` resolves only catalog `envRefs` from
  the encrypted `secretstore` (plus explicit block env and fixed Windows
  `SystemRoot`/`WINDIR`); ambient `os.Environ()` is never forwarded.
- **Per-panel selection.** Named panels own independent sessions/event scopes
  (`agent:panel:<id>`) and selected agent in both the React ACP panel and the
  native MyGo ACP panel; legacy `Panel*` RPCs keep the default panel.
  `available_commands_update` is rendered as a command bar in each panel, and
  each ACP page closes through its panel-scoped close RPC.
- **Managed components and thin fetch.** The Agents settings page (Settings →
  Agents) installs/uninstalls managed npm packages and official CLI installers
  with explicit confirmation, version/platform checks, atomic replacement and
  rollback. npm entries can carry package-specific flags (`--allow-scripts`,
  `--ignore-scripts=false`, `--engine-strict`, optional dependencies) and a
  registry override; script entries download an HTTPS installer into a managed
  per-agent directory with isolated HOME/XDG/APPDATA and can fall back to npm.
  On Linux, managed installs are user-local and need no root; a global install
  must be run explicitly with root in a terminal, and a script that fails on a
  permission-denied global write reports that requirement instead of silently
  elevating. The native quick version manager inspects and activates
  `zetacode`/`zetaide` versions. Nothing is preinstalled. Terminal's host
  binary fetches `zetacode`/`zetaide` on explicit request from npm or GitHub
  Release with version/checksum verification and atomic activation; failures
  leave no half-installed state.

The agent-side dispatch catalog is exposed to Zeta's own `task`/Team loop:
external agents require explicit per-agent launch consent (Deny / Allow once /
Always allow, audited and revocable), credentials stay in
`AuthStorage`/`auth-broker`/`auth-gateway` by reference, launches receive only
private env, and optional model routing (for example Codex → GPT) is applied
only when requested and supported by the entry. When no credential env is
injected and no auth method is configured, the agent-side launcher reuses the
adapter's stored login and skips pre-session `authenticate`; it authenticates
the negotiated method and retries `session/new` only if the agent returns
`auth_required`.

Host-owned external sessions are persistent for Vibe/Team workers: one resident
worker keeps one ACP child and session across turns (`ExternalAgentSession`),
prompts are queued one at a time over that connection, cancellation uses
`session/cancel`, `vibe_kill` sends `session/close` and terminates the child,
and a crashed child is resumed with `session/load` when the adapter advertises
it (or restarts fresh/fails clearly per the configured policy). The same
session/launch code backs one-shot `task` dispatch. `vibe_spawn` accepts an
optional `externalAgent` catalog id (or `external:<id>`) in place of or
alongside `cli`; `/team spawn` accepts `--external-agent <id>`, and a Team
catalog role may declare `externalAgent`. External workers support
`vibe_send`/`vibe_wait`/`vibe_list`/`vibe_kill` plus resident/ephemeral
lifecycle and Team workspace/module-scope audit, but not local-only
`outputSchema`/`thinking`/goal controls or direct Team room injection.

### Zeta-side first batch and managed installs

The first batch explicitly prioritized by ADR-0239 is Codex, Claude,
Antigravity, OMP, Pi and DeepSeek Harness. DeepSeek Harness launches
`dsh --profile acp`; Pi's managed recipe installs both
`@earendil-works/pi-coding-agent` and `pi-acp`. Detection prefers an explicit
`ZETACODE_EXTERNAL_AGENT_<ID>_PATH` override, then Zeta's managed tree
(`~/.zeta/agent/external-agents/<id>`, or `ZETA_EXTERNAL_AGENTS_DIR`), then
`PATH`.

```sh
# List detected/managed external agents and their install recipes
zetacode agents external list

# Explicitly install/update an npm-backed agent into Zeta's managed tree
zetacode agents external install codex --yes
zetacode agents external install pi --yes
zetacode agents external install deepseek-harness --yes

# Remove only Zeta's managed tree; global/PATH installs are untouched
zetacode agents external remove codex --yes
```

Install/update requires `--yes`, pins the catalog package/version set, installs
into a staging directory, verifies the expected ACP binary, and atomically
swaps with rollback. OMP and Antigravity use their official installers and are
reported as explicit instructions rather than downloaded or executed. Nothing
is installed during detection, panel opening or session creation.

See [`../document/acp-external-agents.md`](../document/acp-external-agents.md)
for the internal inventory of both ACP sides and the open decisions.

## Conformance checks

```bash
# ACP protocol/unit tests
bun test packages/coding-agent/test/acp-agent.test.ts

# Host smoke: initialize -> session/new -> prompt
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}' \
  | zetacode acp --no-session
```

For a full host test, keep the process open and send the JSON-RPC sequence
above. A process that exits before `initialize` is usually a missing model/auth
configuration or an argument error; check stderr.
