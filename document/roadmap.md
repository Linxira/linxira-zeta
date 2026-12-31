# Zeta Development Roadmap

> **Recent work and unfinished items only.** Completed capabilities, retired
> surfaces, shipped release batches, and dated investigations are archived in
> [`roadmap-archive.md`](./roadmap-archive.md); read that only when tracing
> history. The open ADR list is in [`document/adr/README.md`](./adr/README.md)
> (with older accepted/superseded rows in [`document/adr/archive.md`](./adr/archive.md)).
>
> **Product baseline:** OMP `v19.3.0` fork ([ADR-0108](adr/0108-omp-19-3-product-fork.md)).
> Upstream is read-only reference only; later manual intake is recorded in
> [`upstream-manual-implementations.md`](./upstream-manual-implementations.md)
> ([ADR-0115](adr/0115-upstream-reference-manual-implementation.md)).
> **Current line:** 1.5.x. Latest shipped Zeta tag: **v1.5.47** (Zeta
> Terminal's latest tag: **zeta-terminal-v1.5.45**). Next: **1.5.48**; its
> scope is prepared and the release is held by the owner — no tag, publish, or
> release until the owner explicitly reopens the gate.

## Current execution plan (updated 2026-12-28 — main-agent delegation + Linxira/Terminal)

The owner accepted the 2026-12-28 batch plan: task-level main-agent
delegation first, explicit user-authorized mode commands, then long-term
worker relationships and main-created group chats. Keep the existing 1.5.44
invariants: no 2.0 work, no second runtime/scheduler, Linux first-class,
Windows second-class, no visible browser/GUI, and do not replace the user's
local binaries. ADR-0226 records the bounded-assignment/control boundary.

| Batch | Near-term status | Work |
| --- | --- | --- |
| **0. Current-batch closeout** | `TerminalHtmlPreview` (`5fd77d36a99`), `AgentAskFixes` (`f39b5536fed`), `TerminalLinxiraBootstrap` (`6bae3fbf829`), `MainDelegation` (`ab2f7516019`), and `PluginWorkspaceScope` (`d1bb8fa96dd`) are integrated on main; `PluginDocsShape` edits remain uncommitted | Finish `PluginDocsShape` and `zeta-plugins` docs + `linxira-system` skeleton review. Keep each slice's focused tests and branch-registry row. |
| **1. Linxira/Terminal system loop** | Workspace-scoped plugin activation integrated (`d1bb8fa96dd`, focused tests 25 pass); Terminal bootstrap integrated (`6bae3fbf829`); remaining Batch 1 slices pending | Finish `linxira-system` skills/pages/capabilities; workspace-scoped plugin activation via optional `zeta.workspacePaths` for only `~/Linxira/system` and `~/Linxira/debug` is integrated (no new scope/registry, no fake allowlist); Terminal first-run provisioning core is integrated (confirm/progress/rollback, registry resolution); still need quick buttons + Resume rail, plugin install hookup, read-only Crash Watch event notification channel with confirm-before-`linxira-crash investigate`, and `/usr/bin/zetacode` wrapper ownership decision. |
| **2. Task-level main delegation (P0)** | Integrated on main (`ab2f7516019`, ADR-0226); combined focused tests 44 pass / 0 fail across 5 files | `delegate_main` bounded assignment and `control_main` user-authorized Vibe/Team/exit commands landed with docs/tests. Keep `mode` tool restrictions and `agent://` artifact semantics unchanged; two-process MeshNode path is implemented but still needs a live two-process E2E check. |
| **3. Long-term worker model** | Design decision pending; not part of this ADR | Decide true subagent (existing `task`/Vibe worker contract, unchanged `agent://`) vs managed main (independent main + explicit revocable supervisor binding). Any persistent reporting line needs its own ADR and explicit ADR-0112 exception. Team/Rooms use IRC/room log; no duplicate delivery. |
| **4. Main-created group chats** | Later | Reuse Rooms/Team room infrastructure so a main can create/invite peers to a group chat, manage membership/rounds/replies, and keep one room log. No second transport/store/scheduler, no authority transfer, no automatic cross-room forwarding. |

Near-term acceptance for Batch 2: focused tests for cross-main assignment
result/artifact correlation, async completion/cancel/timeout, busy/offline and
loop prevention, user-authorized Vibe/Team/exit commands and denial paths, and
an unchanged traditional `task`/`agent://` path. Batch 1 acceptance remains the
existing Terminal/Linxira checks; nothing in Batch 2 changes the 1.5.44
external-agent or release-scope gates.

## 1.5.45 candidate handling (historical input; `v1.5.45` is tagged)

| Item | Handling decision | Evidence / next gate |
| --- | --- | --- |
| Zeta-side external agents | **First slice landed**: first-batch catalog aligned with DSH Go (`codex`, `claude`, `antigravity`, `omp`, `pi` using `pi-acp` + Pi CLI, `deepseek-harness` using `dsh --profile acp`), explicit managed install/update/remove under `~/.zeta/agent/external-agents/<id>` (or `ZETA_EXTERNAL_AGENTS_DIR`), pinned npm versions, staging + verification + atomic swap/rollback, CLI `zetacode agents external list|install|update|remove`, tests + ADR-0239. | Detection never installs; official OMP/Antigravity installers stay manual instructions. Follow-up: live smoke against real installed adapters and Team resident external workers. |
| Team third-party resident workers | **Merged into main (ADR-0240)**: `ExternalAgentSession` owns one persistent ACP child/session per external worker; `vibe_spawn` accepts `externalAgent` / `external:<id>`, `/team spawn` and Team roles accept external selectors; external workers use the existing Vibe `AsyncJobManager`/turn queue/turn-result and `agent://<id>` artifacts, support resident/ephemeral lifecycle, `vibe_send`/`vibe_wait`/`vibe_list`/`vibe_kill`, and Team workspace/module-scope audit. | Focused tests 170 pass / 1 skip; caveats documented: no local-only `outputSchema`/`thinking`/goal controls, no direct Team room injection, ACP permission requests deny unless host policy supplied, out-of-scope writes are post-turn audited/reverted rather than blocked mid-turn, cross-restart resume needs adapter `loadSession`. |
| Terminal native settings for Zeta core | **Merged into main** (`terminal/mygo-trial/native/shell/settings_zeta_core.go`, `settings_zeta_core_test.go`, `i18n_zeta_core.go`): native ZETA CODE CORE nav with Server (identity/safe `/api/web-config` summary, `backend.enabled`/`backend.workspace`), 2FA (status/enroll/confirm/policy/confirmation-gated disable) and IM/Channels (status/lists, instance enable/disable), offline state without starting host, complex pairing/QR/binding flows open existing scoped pages. | Focused Go tests pass on main; serve remains optional per ADR-0139, no new backend route/storage, secrets never rendered. |
| Personal Harness quick IM bind | **Merged into main**: `/im bind` (alias `/channels bind`) resolves eligible main/direct long-term child conversations, updates matching entrances in place, and writes through `RuntimeSettingsClient.saveBinding` (`/api/im/conversations`, `/attach`, `/api/im/bindings`) with no host autostart. | Focused tests 23 pass; `docs/agent-modes.md`, `docs/channels*.md`, `docs/im-runtime-ui.md` updated; full terminal page editors remain. |
| "425" / always-on backend | **Closed as no literal 425 feature/port/setting.** Meaningful 425s are HTTP 425 Too Early transient handling. Actual ports are 43141/43143/43147; `backend.enabled` defaults true, `backend.autostart` defaults false; standalone `zeta` owns no host/ports/IM/2FA (ADR-0139). | If the owner meant a specific port/feature, provide the source; do not add a fake 425 setting. |
| Answer artifacts (`answer://`) | **Core + TUI merged into main**: workspace `.zeta/answer/<slug>.{html,md}` handler with offline HTML CSP/atomic writes/containment, write/bash/eval metadata, BTW persistence, TUI answer pin/history/async activity/zetaide handoff, html-report skill/docs; mirrored contract removed. | Focused tests pass on main (core/TUI 35, TUI follow 3); TSP/Terminal answer surface still open (no `answer://` link router, no workspace answer API route, MyGo HTML preview only accepts absolute local paths). |

## 1.5.44 execution plan (historical; shipped as `v1.5.44`)

The 1.5.44 batch has seven slices. Do not start 2.0 work or add a second
runtime/scheduler. Linux is first-class, Windows second-class; no visible
browser/GUI popups; do not replace the user's local binaries.

| Slice | Status | Remaining work |
| --- | --- | --- |
| **A. 1.5.43 visual regressions** | A1–A3 fixed in the working tree (focused composer + pointer tests green) | Keep A4 contracts intact: `TurnUsageSummary` fields, six-field OMP turn footer + Copy/Retry/Rewind/Fork, `display.turnFooter.*` defaults, `write` expanded / read-search compact / bash folded, Ctrl+O expansion, whole-turn collapse, hover, unified `zeta.ui.*`, progressive/present settings. |
| **B. Personal Harness surfaces** | Merged into main (`personal-harness/`, slash commands, prompt overlay, tests + ADR-0216) | Keep `PERSONA.md`/Team persona isolation and no-new-storage invariants; verify `/chat`/`/role`/`/persona`/`/bind` across TUI/IM/gateway. |
| **C. Ultra Plan completion** | Merged into main (`/plan` + `/plan-ultra` shared handler, workflow table, Plan→Goal state, ADR-0217, tests) | Verify TUI/IM/gateway parity and Hub status projection in final focused checks. |
| **D. Waiting sequence + TSP** | Merged into main (`ui/dock/waiting.tsx`, role painter, TSP props/actions, event-controller wiring, ADR-0218, tests) | Verify TUI/TSP parity and expand/stop behavior in final focused checks. |
| **E. External-agent catalog / broker / launcher** | Merged into main (`external-agents/`, consent/audit settings, broker, launcher, task hook, tests) | Verify live task/Team closed loop against real installed Codex/Claude/OpenCode/Antigravity adapters; keep credential-reference and no-ambient-env guarantees. |
| **F. Zeta Terminal catalog + thin Terminal** | Integrated on main 2026-12-27 (`terminal/pkg/acp/` catalog/auth/env/fetch/versions, per-panel registry, native MyGo + React ACP panels, commands, settings Agents, thin host fetch, tests + ADR-0215/0219) | Keep terminal-detection/default-open and any remaining UI polish honest; Windows/Linux Go + frontend checks green locally. |
| **G. Governance + dual release** | ADRs 0214–0219 recorded; release-scope 1.5.44 pins REQ-285 + REQ-286; changelogs, docs, requirements ledger, and Terminal fork log updated | Historical: `v1.5.44` is tagged; current release state is the version gate below. |
| **Known 1.5.43 follow-ups** | Non-blocking cleanup | Migrate compatibility aliases `AGENTS_HUB_ACTION`/`AGENTS_HUB_OPEN`; move old `subagents.*` emission and the legacy inbound mapping off the new `agents.*` action surface; migrate `composer.tsx` viewing header `focus:<id>` to `agents.agent.open:<id>`; refresh stale dock-slot comment in `modes/types.ts`; keep `BottomHud` test settings (`cfgStartupQuiet`/`cfgTuiSidebar`). Use `gh` CLI/API for release queries; never force-push. |

### Terminal — MyGo native-frontend migration (P0–P6)

P0/P1 are pinned and shipped (current MyGo pin is beta.19 in
`terminal/mygo-trial/go.mod`). Native slices are in
`terminal/mygo-trial/native/`; `-legacy-webview` keeps the React-in-WebView
rollback. Remaining work:

- **P2–P6 parity and acceptance:** live windowed IME, remote SSH/WSL/durable
  PTY checks, MyGo selection/copy/trim API gaps, visible Linux WebKitGTK and
  full NSIS installer build, ACP/launcher/preview-editor/file-tree-mutation
  panels, broader shortcut coverage.
- **TSP acceptance:** slash-menu packaged host + real IME run; TSP shell /
  launcher matrix for fish/zsh/WSL/SSH/npm `.cmd`; MyGo P2–P6 stability remains
  the dependency for the 2.0 TSP upgrade.
- **Thin host + ACP catalog:** slice F above (ADR-0215 / ADR-0186 amendment).
- **Basic apps (2026-12-28):** native PDF.js preview (ADR-0223), embedded read-only SQLite Database (ADR-0223), direct SSH profile manager over the Wave backend (ADR-0224), read-only external LKB Knowledge Base view (ADR-0224), Notes Edit/Preview with live Markdown, native font-family/font-size/cursor settings, and the Nushell OSC 133 scroll fix are integrated in main's working tree. Focused Go/TS tests cover them; packaged GUI/WebView, real SSH and live LKB smoke remain manual acceptance. Terminal remote records/LAN trusted-host sharing is Proposed ADR-0225 (owner decisions collected separately; TSP work unchanged).

### Agent and IDE entry points with access to each other's pages

ADR-0117 is accepted; ADR-0120 (foreground IDE handoff) and ADR-0121 (Agent
Hub on the owning ACP session) are still **Proposed**. Remaining acceptance:
Agent→IDE preview/edit/return and IDE→Agent Git/Hub with one owner per buffer
and LSP workspace, focus return, and workspace/session identity across both
entries.

### Team Agent Git review with multiple repositories

The Team Git review implementation is in the tree (repo list, selected-repo
file list and diff decoupled). **Remaining:** current-build TSP acceptance on
the reported multi-repo workspace (opening, switching repos, diff and return
with selection intact); REQ-194 remains SCOPED.

### Links and TUI mouse — current status

| Surface | Remaining |
| --- | --- |
| `local://` | Session scratch has `uiLinkable = false`; `/local` selects it explicitly and currently opens an external editor. |
| Terminal PTY paths → editor | `term-links.ts` opens an external app; target the active embedded IDE with one-based line/column and explicit external-open action. |
| zetaide terminal/editor | Tabs and `OpenFileAt` work; ordinary text paths still lack one-based line/column parsing. |
| TSP slash menu | Peer fixture covers single-click completion/Enter/close/focus; packaged host and real IME input still need a run. |

`tui.mouse` defaults to true (owner decision 2026-12-21); keep `tui.mouse:
false` as the native-selection/wheel escape hatch.

### Existing zetaide capabilities

The reference inventory remains [`termide/VENDOR.md`](../termide/VENDOR.md) and
[`document/capability-inventory.md`](./capability-inventory.md); completed
capability lists are in `roadmap-archive.md`.

### Upstream OMP manual-intake verification

The 2026-12-07 audit found code/tests for eight items; open verification:

- **Real regression:** `agent-session-retry-fallback.test.ts` case `drops
  classifier refusal messages before later prompts` expects `sessionStopCalls`
  `[1, 2]` but gets `[1]`; trace before changing emission/order.
- Remaining evidence: real subagent spawn/revive and peer message during the
  final report; Windows two-process/WAL credential lock soak; Anthropic
  Claude→GLM→Claude proxy matrix; compaction 429/5xx and long session; live
  gateway model-cache refresh; full `models --json` secret redaction; dedicated
  ACP `session/new` empty-cwd test; full OpenAI 5xx fallback matrix.

### Post-19.3 upstream intake — synced vs not

Full matrix and ownership live in
[`upstream-manual-implementations.md`](./upstream-manual-implementations.md).
Open queue (read-only reference, manual Zeta implementation only):

- **B1/session/config:** settings YAML comment preservation (`#21119`), verify
  remaining session recovery cases; responses replay `created_by` check
  (`#20617`); auth-gateway `response_format` (`#20815`); evicted-job filter
  unrestricted undefined owner (`#21268`); native early-stop output reporting
  (`#18250`).
- **P2 candidates:** ACP empty-session list/close (`#22033`), transcript
  staging freshness (`#21102`), snapcompact missing-glyph tolerance
  (`#21004`/`#20999`), unverified subagent/restart cases.
- **19.4.6–19.4.8 gaps:** credential `unlock`/`rekey` under SQLite write lock
  (`#21953`); ACP empty-session list/close; reproduce-before-fixing cases
  (`#21986`, `#21837`, `#22018`, `#21685`, `#22001`/`#22005`); case-specific
  evidence (`#21804`, `#21619`, `#21770`/`#21801`, `#21939`); P1/P2 list
  (`#21933`/`#21936`, `#21930`, `#21885`, `#22023`, `#21811`, `#21793`,
  `#22062`, `#21926`, `#21323`, `#22013`/`#22014`/`#22012`, shell/native group).

### Pending product decisions

1. MyGo P4 chooses the browser embedding route covering ordinary browsing and
   CDP, and P6 records the Linux AppImage decision.
2. Runtime boundary and cross-page routing after testing shared workspace,
   buffer, and session behavior (ADR-0117/0120/0121).
3. Open investigations and owner decisions are indexed in
   [`pending-investigations.md`](./pending-investigations.md): remote SSH
   pairing/endpoint 2FA (ADR-0201), ADR-0147 coordinator, MyGo Agents rail E2b
   (ADR-0200), PiBot triage, ADR-0168 verifier follow-ups, Stencil Cloud rows
   (ADR-0190), ACP external-agent command gap, RobotZeta deployment boundary
   (ADR-0098/0199), external-source ingress (ADR-0206).
4. All open ADRs (Proposed) are listed at the top of
   [`document/adr/README.md`](./adr/README.md#open-decisions-all-proposed).

## Open work — architecture and product

- **P0 LSP memory discipline & multi-language server strategy:** per-(repo,
  language) RSS ceiling, idle LRU eviction, restart on breach; prefer
  Rust-native servers and TypeScript 7/go server; expose extra args/env;
  graceful degradation; measure before/after. REQ-186 remains SCOPED.
- **P0 Model control verification:** confirm remaining Layer 4 Blueprint and
  Layer 5 adapter scope against ADR-0149/0150 rather than the older pause
  wording in the archive.
- **P1 Surface-scoped tool exposure hardening:** `channels.enabled` copy must
  not imply capability grant; bot sink set remains explicit; future
  surface-conditional prompt options must be immutable per session or paired
  with `refreshBaseSystemPrompt`.
- **P1 Agent-authored plugins:** core shipped; remaining acceptance evidence and
  page-protocol gaps only (not a new lifecycle design).
- **P1 Super-agent rooms:** Room primitive is VERIFIED; contacts/UI and
  resident-main delivery hardening remain (overlaps Personal Harness slice B).
- **P1 OpenCode commands + custom commands:** finish prompt-substitution and
  combined command gaps; add the `agent` field on commands.
- **P2 Embedded MCP recognition:** CodeGraph/analysis MCP recognition and
  name-collision/priority rules (ADR-0025 recognizes, never auto-installs;
  ADR-0172/0173 cover presets/`mcp_manage`).
- **P1 Channels/remote:** finish IM wave 2 platforms (Matrix/Signal/SMS/LINE/
  Teams/IRC/Mattermost); Feishu/Discord three-shape IM QA; external-source
  ingress plugin adapters (ADR-0206 Proposed); remote endpoint device
  pairing/2FA (ADR-0201 Proposed); Remote Host/SSH-owned session remaining
  pieces; RPC attachment identity/revocation (ADR-0204 Proposed); Orca external
  integration remains owner-paused; TSP-sdk upstream sync paused (verify the
  1.5.30 sync note against this pause).
- **P1 Terminal restart recovery:** persist/restore workspace
  tabs/panes/splits/focus/cwd/scroll and per-pane session identities with
  writer/lease checks; no credentials in manifests; Linux/Windows smoke.
- **P1 Team/Vibe follow-ups:** dead recovery/lease/role similarity; ADR-0168
  multi-verifier fan-out, worker-side target selection and retry; per-group
  functional coordinator gated on ADR-0091/0112 TeamPlan flow.
- **P2 2.0 collaboration candidates:** cross-agent collaboration beyond the
  1.5.44 external-agent slice; TSP topology/ring view; connected-vs-standalone
  semantic parity (capability inventory C12); subagent preset/catalog; remote
  bot/Team resume; full TSP upgrade after MyGo P2–P6.
- **P2 Pi 1.10 review candidates:** decision models / `classify()`, lazy MCP
  pending namespaces, llama.cpp thinking levels (small priority), model
  picker tags/sorting, Radius observe-only.
- **P2 robzeta:** enablement/upstream alignment and GitHub bot Team integration
  (ADR-0199 Proposed; deployment/language boundary open).
- **P1 Tracking v2 — long-term tracking and user-message governance (ADR-0231 Accepted):** versioned `.zeta/tracking/` schema (`schemaVersion`, structured `requirements` with stable `treq_` IDs, lifecycle, reason, refs; typed action events), `source.sessionId` + `source.entryId` binding, and deleted-session/resume resilience (`source.fallback.excerpt`, `source.fingerprint`, `source.aliases`, resume/migration rebind, non-error unavailable result). Resolve exact wording with `history://`/`session://` `?entry=`/`?fingerprint=` (full original text by default; no transcript copy in tracking). Staged: P0 schema/tool/message binding/rebind, P1 inbox/brief/doctor/requirement board, P2 timeline/pulse/time-capsule. Reuse existing tracking files and Web/TUI tracking surfaces; no new DB, scheduler, or background model.
- **P1 Personal-agent modes, five senses, and operational DB (ADR-0232 Accepted):** default-workspace `.zeta/personal-agent.json` + `/persona-mode basic|extreme` as a workspace settings surface (never a `ModeId`, no second persona store); five host-owned senses (energy/patience/curiosity/social/mood) with 0–100 internal values, qualitative bands, lazy daily decay/restore, shared state across all groups, basic master partial exemption vs extreme normal cost for every interaction, master/@mention never suppressed, audited deterministic deltas, no fake telemetry; autonomous groups gated by host rules plus a model reply-or-silence decision; proactive sends via the existing session idle-maintenance hook (no new timer/scheduler); `~/.zeta/agent/personal-agent.db` operational schema (`personal_settings`, `senses_state/events/daily`, `group_autonomy_state`, `personal_ingress/cursor`, `social_state`, `proactive_log`) explicitly not a memory store (mnemopi remains semantic memory, `PERSONA.md` remains persona input, LKB/LOB, `rooms.db`, history, and stats boundaries unchanged). Staged P0 foundation, P1 sources/autonomy, P2 surfaces.
- **P1 Personal-agent source/operation adapters and long-term-subagent binding (ADR-0233 Accepted):** separate information-source (read inbound) and operation-source (actions/outbound) interfaces plus built-ins; the side's main agent chooses which owner-enabled interfaces to use subject to bindings/consent; source capability matrix (`delivery`, `trigger`, `canAddBotToGroup`, `autonomousReply`, inbound/outbound/proactive, `connectorType` official-api/protocol-bridge/db-bridge/computer-use/external-source, `auth`/`consent`); trigger-level @ restrictions distinct from group policy `observe`/`mention-only`/`autonomous`; GitHub/GitHub Issues/email, root-Linux WeChat/QQ bridges, computer-use, and user-supplied DB bridges via adapters with no decoder/bridge auto-install and no second scheduler/store; personal agent played by a main's roleplay or a long-term child subagent dispatched by that main; IM/special sources may bind to a main or explicit `longTerm: true` child subagent (Team resident qualifies); built-in IM binding selector lists only mains and long-term children, shows the tag, hides ordinary subagents by default, and rejects them server-side; no auto-spawn; owner bindings/credentials. Staged P0 contracts/selector, P1 personal ingress/bridges, P2 breadth.
- **P1 Personal-agent ambient plugin streams ("无感") and main-agent definition (ADR-0241 Accepted):** formalize "无感" as passive host-admitted stream perception for outbound/action, game, and self-initiated code/research work events; main agent is stream/policy owner and default consumer without subagent-to-main contact, reporting lines, or `agent://` chat; installed plugins own I/O while host owns manifest validation, admission, dedupe, bounds, provenance, `personal_agent.db` stream tables, and observe/wake/ignore policy; no second scheduler/store; host perception layer/point runtime + `personal-agent.db` perception/senses tables implemented (`packages/coding-agent/src/personal-agent/perception*.ts`, tests pass); plugin stream manifest/API, `personal_stream_events`, and wake/visibility policy remain P1 planned.
- **P2 `/tracking start` copy:** name the memory boundary and
  `tracking.enabled` gate in the slash-command copy.
- **P2 Memory stability remainder:** `bun.lock` lockfile v1 → v2 under Bun 1.4
  (desktop memory visibility remains owner-held).
- **P3 Vim input mode extension / removed-feature backlog:** deferred until the
  P0/P1 queue clears; build in-house on demand.

## Deferred Queue

Long-term or paused items; do not schedule without an explicit owner decision.
Detailed rationale and measurements are in
[`roadmap-archive.md`](./roadmap-archive.md).

- **Team intelligence metadata & line provenance** (ADR-0090 Proposed; run
  ledger, edit events, commit trailers/notes; trigger: formal team-intelligence
  workflow, multi-person permissions/attribution, or compliance demand).
- **Task-panel plugin** (design complete in `document/task-panel-design.md`,
  no implementation; schema/scope/disable semantics still undecided).
- **Pet side product** (`@linxiraos/pet` interface only; not shipped with Zeta).
- **Memory content write surface** (backend capability matrix, redact path,
  local read-only choice; owner has not selected).
- **robzeta container CLI contract residue:** XDG directory names need
  container validation; `PI_ROOT`/`OMP_*` rename deferred by brand ruling;
  image tag/stage naming; unix group `omp`; Python SDK default command names;
  robzeta scratch `.omp-*` names; prose naming pass.
- **Tracking panel** markdown read limits (`readMarkdownDir` reads full
  sessions/summaries/plans without count/byte caps).
- **Audit leftovers:** dedupe WeChat login state machine across CLI/GUI/
  gateway; validate user/project write layer in settings panel; `@status`
  write-layer selector; `@workspace use` mode validation; align IM/CLI session
  command vocabulary.
- **Memory settings write layer:** project-layer writes currently require
  editing `<repo>/.zeta/config.yml` by hand; generalize settings save path.
- **Dangling reference:** `document/plugin-system.md` still points at missing
  `document/agent-team-plugin.md`.
- **Node residue:** `termide/npm/ide` launcher shebang/engines and install
  docs; README install-prerequisite wording. Explicitly keep Node for
  Electron/main-process, CI publishing, build tools, user tools, Docker shim.
- **Test wall-clock cleanup:** identify and remove fixed-duration races in
  microtask tests; keep real-I/O waits.
- **Fallback revert churn policy:** decide whether a cooldown-expiry retry
  should skip reverting to a just-rate-limited primary for very short windows.
- **Bidirectional subagent relay (`zeta-relay`)** and **super-agent runtime**:
  follow standard frameworks; no second scheduler; deferred.
- **Kernel ABI / vanilla Pi / taste merge:** dependency-inversion size and
  decision points are recorded in the archive; not scheduled.
- **jcode engineering-practice candidates:** published in
  `document/jcode-evaluation.md`; deferred.
- **Agent tool-call token/cost efficiency research:** long-term, unscheduled.
- **Upstream 2.0 evaluation candidates:** full unified backend, omp²/pi-durable,
  tier-1 list; read-only review only on explicit owner request.
- **MyGo upstream feedback + showcase (later):** re-check
  `document/mygo-upstream-gaps.md` against current beta.19, then submit selected
  generic issues/PRs upstream after owner approval; add Zeta Terminal to
  `egoist/mygo-showcase` later with clean native-shell + expanded-TSP
  screenshots. Current mainline stays regular Zeta Code releases plus Terminal
  detail/TSP polish.

## Owner holds (2026-11-12)

This heading is referenced by docs; holds require an explicit owner instruction
naming the item to reopen.

- **Android native development + formal release assets — held** (ADR-0034;
  REQ-018/019). Existing source and debug-build evidence stay; no emulator
  install, release keystore or asset while held.
- **Desktop new development — held** (ADR-0034). Existing Electron/SSH source
  is preserved; Terminal native shell work is separate and active.
- **Audio / STT / TTS / system microphone provider compatibility — held**
  (ADR-0034/REQ-089), with the already-approved exceptions in ADR-0149 and
  ADR-0150 (`/live` STT+TTS). No new provider installs while held.
- **Work Studio multi-terminal manager — superseded by retirement**
  (ADR-0096/0100); no separate manager page; Terminal owns its panes.
- **Old TY/TUI PR #281 — held, unmerged**; no review/comment/cleanup.
- **QQ and WeCom channels — paused** (ADR-0035): retain OneBot source, no
  bridge bundling/auto-install, no new adapters; Feishu/Slack/Discord remain
  the supported enterprise/DM surfaces.
- **External-device push/2FA policy:** no push provider install/config until
  the owner decides ADR-0201; local TOTP/recovery/device binding evidence stays.

## Version and release gate

- **Current line:** 1.5.x. **1.5.47** is the latest shipped Zeta tag
  (`v1.5.47`; `v1.5.44`–`v1.5.47` are tagged). Zeta Terminal's latest tag
  is `zeta-terminal-v1.5.45`. **Next:** 1.5.48; its scope is prepared and the
  release is owner-held — do not tag, publish, or release it until the owner
  reopens the gate. Keep 2.0 content out.
- **1.6.0 enterprise line:** enterprise cooperation hub (Go data plane + PostgreSQL),
  per-principal key distribution/entitlements/quotas and hierarchical Work-report
  aggregation ship in 1.6.0. The Hub admin UI is a conventional external web app
  (SPA/server-rendered/static assets, configurable base path), not MyGo or a
  Terminal native shell. AxonHub is reference-only under ADR-0246's license and
  reuse boundary. The 1.5 line only adds incremental local/Stats/pages,
  prompt-quality and report-snapshot features; no enterprise hub, Go hub or PostgreSQL
  is bundled into 1.5.
- **Release process:** follow [`document/release.md`](./release.md) and
  [`document/agents/workflow/release-publish.md`](./agents/workflow/release-publish.md).
  A code/test/config/generated change needs a push-CI-green source commit;
  cancelled/skipped runs are not green. Use `bun run check:ts`, focused tests,
  and `bun check` on Linux; Windows `check:rs` `link.exe` is a known environment
  issue. Use `gh` CLI/API for push/query; no force-push.
- **Release scope:** declare REQ/ADR scope in `release-scope.json` (component
  releases stay under `componentReleases`), cite ADR IDs in release notes, and
  pass `check-adr`, `check:reqs`, release-scope/notes gates.
- **Thin Terminal:** no full-family bundles; Zeta Terminal manages its own
  `zetacode`/`zetaide` binaries through GitHub Release or npm (ADR-0186
  amendment); the linked package repository carries Terminal-side metadata/logic
  only.
- **2.0 gates:** ADR-0161 clean release history and ADR-0162/0197 release-order
  rules; 1.5 carries the former 1.6.0 scope, TSP upgrade and cross-agent
  collaboration land in 2.0 only after acceptance. Older dated release notes
  are in [`roadmap-archive.md`](./roadmap-archive.md).
