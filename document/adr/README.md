# Architecture Decision Records

`document/adr/` is Zeta's durable decision record and the long-term tracking
surface for contract-level choices. An ADR explains **why** a choice was made
and what it costs. It is not a changelog, a plan, or a design doc: code, schemas,
and the linked docs remain the source of truth for current behavior.

**Reading order:** open decisions (`Proposed`) and recent decisions are below.
Older accepted records and all superseded/deprecated records live in
[`archive.md`](archive.md) — read the archive only when tracing history.

## Open decisions (all Proposed)

35 decisions await evidence or an owner decision. Newest first.

| ID   | Title | Status | Date | Supersedes / superseded by | Links |
| --- | --- | --- | --- | --- | --- |
| [0207](0207-tui-component-system-turn-telemetry-and-whole-turn-folding.md) | One TUI component system, OMP-native turn telemetry, and whole-turn folding | Proposed | 2026-12-26 | Extends [0108](0108-omp-19-3-product-fork.md), [0111](0111-tsp-surface-presentation.md), [0115](0115-upstream-reference-manual-implementation.md), [0194](0194-in-app-update-page-restore-and-progress.md); presentation only; old `zeta.btn`/`zeta.app.*` roles are retired in the same batch | [TUI docs](../../docs/tui.md), [Settings docs](../../docs/settings.md), [design tokens](../agents/surface/design-tokens.md) |
| [0206](0206-external-source-ingress-via-plugin-adapters.md) | External source ingress via plugin adapters | Proposed | 2026-12-26 | Extends [0112](0112-peer-main-sessions-no-pm-leader.md), [0128](0128-team-projects-modules-and-role-catalog.md), [0139](0139-standalone-first-serve-optional.md), [0147](0147-agent-presets-and-groups.md), [0094](0094-team-persona-plugin-packs.md), [0178](0178-session-scoped-plugins-and-managed-plugin-page.md); no second scheduler, no auto-spawn, no auto-forward | [Pending investigation](../pending-investigations.md), [Plugins](../../docs/plugins.md), [Vibe and Team mode](../../docs/vibe-mode.md) |
| [0204](0204-rpc-attachment-identity-and-revocation.md) | RPC attach identity and revocation | Proposed | 2026-12-25 | Extends [0174](0174-liveness-safe-attach-and-cross-host-resume.md); additive attachment id, dedicated 4009 close, no exclusive attach and no TSP change | [pi-rust D1 survey](../rust-kernel-investigation.md#6-d1-transportcontract-candidate-list-2026-12-25) |
| [0201](0201-remote-endpoint-device-auth.md) | Remote endpoints: device pairing, endpoint identity, and 2FA policy | Proposed | 2026-12-25 | Extends [0195](0195-remote-ssh-managed-tunnel-and-host-registry.md), [0174](0174-liveness-safe-attach-and-cross-host-resume.md); no private-key QR, no public relay, no IP identity | [Pending investigation](../pending-investigations.md), [remote design](../remote-host-design.md) |
| [0199](0199-bot-team-integration.md) | GitHub bot Team integration: one Team session per issue, entered by a new task type | Proposed | 2026-12-24 | Extends [0128](0128-team-projects-modules-and-role-catalog.md), [0127](0127-vibe-roles-are-durable.md), [0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md); keeps the one-issue-one-PR rule | [robzeta workflow](../agents/workflow/robzeta.md), [Vibe and Team mode](../../docs/vibe-mode.md), [worker driver](../../python/robzeta/src/worker.py), [sandbox](../../python/robzeta/src/sandbox.py) |
| [0121](0121-acp-session-agent-hub.md) | Open the Agent Hub on its owning ACP session | Proposed | 2026-12-08 | Implements the Agent Hub route in [0117](0117-agent-and-ide-entry-points.md) | [REQ-194 and REQ-195](../requirements-ledger.md) |
| [0120](0120-agent-foreground-ide-handoff.md) | Hand the Agent terminal to the IDE in the foreground | Proposed | 2026-12-08 | Implements the entry points in [0117](0117-agent-and-ide-entry-points.md) | [Zeta features](../../docs/zeta-features.md#ide-and-markdown-handoff), [requirements](../requirements-ledger.md) |
| [0098](0098-component-release-trains.md) | Component release trains use independent tags and a pinned suite | Proposed | 2026-11-24 | Complements [0072](0072-restore-normal-public-releases.md); terminal train follows [0097](0097-wave-terminal-fork.md) | [Release policy](../release.md), [REQ-150](../requirements-ledger.md) |
| [0090](0090-line-provenance-and-agent-trailers.md) | Line provenance comes from git; agent commits carry an explicit trailer | Proposed | 2026-11-22 | — | [TermIDE blame](../../termide/crates/git/src/blame.rs), [ADR skill](../../skills/official/adr/SKILL.md) |
| [0086](0086-plan-entry-user-intent.md) | Plan entry should follow model-confirmed user intent; keep the Ask gate for 1.5.13 | Proposed | 2026-11-22 | — | [mode tool](../../packages/coding-agent/src/tools/mode.ts) |
| [0082](0082-vibe-team-configuration-scopes.md) | Vibe and Team decisions are session-scoped; model configuration is global or project | Proposed | 2026-11-21 | — | [Vibe mode](../../docs/vibe-mode.md), [Team mode](../../docs/agent-modes.md), [ADR-0038](0038-two-lane-agent-hierarchy.md) |
| [0081](0081-dual-rust-pi-upstreams.md) | Aggregate two Rust Pi reference upstreams; do not fork either one | Proposed | 2026-11-21 | — | [bigfish1913/pi-rust](https://github.com/bigfish1913/pi-rust), [yannelli/pi-rust](https://github.com/yannelli/pi-rust), [ADR-0080](0080-repository-path-governance.md) |
| [0065](0065-feishu-bounded-inbound-resources.md) | Feishu inbound image and file resources use the shared bounded inbox | Proposed | 2026-11-14 | — | [Channels reference](../../packages/channels/README.md), [ADR 0030](0030-im-secret-storage.md), [REQ-040](../requirements-ledger.md) |
| [0064](0064-robzeta-read-only-running-verification.md) | Robzeta running verification reports only the behavior it exercises | Proposed | 2026-11-14 | — | [robzeta workflow](../agents/workflow/robzeta.md), [operator reference](../../python/robzeta/README.md), [REQ-060](../requirements-ledger.md) |
| [0062](0062-generated-name-language.md) | Automatically generated names follow the selected language without translating identity | Proposed | 2026-11-16 | — | [title generator](../../packages/coding-agent/src/utils/title-generator.ts), [REQ-111](../requirements-ledger.md) |
| [0059](0059-vendored-sheetjs-tarball.md) | Studio pins the authoritative SheetJS tarball as a local dependency | Proposed | 2026-11-16 | — | [renderer dependency](../../web-app/package.json), [REQ-099](../requirements-ledger.md) |
| [0058](0058-studio-ida-worker-reviews.md) | Studio IDA reviews fence the existing native worker identity and version | Proposed | 2026-11-16 | — | [native worker](../../packages/coding-agent/src/ida/worker.py), [REQ-099](../requirements-ledger.md) |
| [0057](0057-studio-native-worktree-lifetime.md) | Studio session worktrees retain native ownership through turns and shutdown | Proposed | 2026-11-16 | — | [native boundary](../../packages/coding-agent/src/server/pages-host/services/time-travel-boundary.ts), [REQ-099](../requirements-ledger.md) |
| [0056](0056-studio-session-media-artifacts.md) | Studio image and video jobs publish into native session artifacts | Proposed | 2026-11-16 | — | [session artifacts](../../packages/coding-agent/src/server/web-gateway/artifacts.ts), [REQ-099](../requirements-ledger.md) |
| [0055](0055-studio-session-compaction.md) | Conversation compaction and queued maintenance use native session ownership | Proposed | 2026-11-16 | — | [native session](../../packages/coding-agent/src/session/agent-session.ts), [REQ-099](../requirements-ledger.md) |
| [0054](0054-desktop-webmcp-feature-switch.md) | Desktop enables Chromium WebMCP for typed page tools | Proposed | 2026-11-16 | — | [headless launcher](../../packages/coding-agent/src/tools/browser/launch.ts), [REQ-099](../requirements-ledger.md) |
| [0053](0053-studio-private-prediction.md) | Studio prediction reuses native engines through view-owned private channels | Proposed | 2026-11-16 | — | [native prediction](../../packages/coding-agent/src/predict/client.ts), [REQ-099](../requirements-ledger.md) |
| [0052](0052-studio-input-validation-authority.md) | Studio validates operations at the existing Zeta Host boundary | Proposed | 2026-11-16 | — | [Host registry](../../packages/coding-agent/src/server/pages-host/registry.ts), [REQ-099](../requirements-ledger.md) |
| [0051](0051-studio-project-services.md) | Studio services use the existing workspace broker and exact launch instances | Proposed | 2026-11-15 | — | [broker](../../packages/coding-agent/src/launch/broker.ts), [REQ-099](../requirements-ledger.md) |
| [0050](0050-studio-time-travel.md) | Time Travel snapshots belong to the native Host and session tree | Proposed | 2026-11-15 | — | [native session](../../packages/coding-agent/src/session/agent-session.ts), [REQ-099](../requirements-ledger.md) |
| [0049](0049-studio-native-evaluations.md) | Studio evaluations execute through the existing native session | Proposed | 2026-11-15 | — | [evaluation operations](../../packages/coding-agent/src/server/pages-host/ops/evaluations.ts), [REQ-099](../requirements-ledger.md) |
| [0048](0048-studio-memory-private-credentials.md) | Desktop memory credentials supplement the existing Zeta runtime authority | Proposed | 2026-11-15 | — | [Host](../../packages/coding-agent/src/server/pages-host/server.ts), [REQ-099](../requirements-ledger.md) |
| [0047](0047-studio-runtime-private-resources.md) | Studio runtime resources retain Zeta serve ownership | Proposed | 2026-11-15 | — | [serve registry](../../packages/coding-agent/src/server/serve-registry.ts), [REQ-099](../requirements-ledger.md) |
| [0046](0046-studio-workspace-file-resources.md) | Studio workspace file resources use the existing Host authority | Proposed | 2026-11-15 | — | [files family](../../packages/coding-agent/src/server/pages-host/ops/files.ts), [REQ-099](../requirements-ledger.md) |
| [0045](0045-studio-command-terminal-workspace.md) | Studio command terminals retain their workspace | Proposed | 2026-11-15 | — | [terminal gateway](../../packages/coding-agent/src/server/web-gateway/terminal.ts), [REQ-099](../requirements-ledger.md) |
| [0044](0044-studio-tag-sync-automation.md) | Studio tag sync automation | Proposed | 2026-11-14 | — | [Studio sync](../../scripts/studio-sync.ts), [gate profiles](../../scripts/studio-gate.ts) |
| [0043](0043-studio-conversation-contexts.md) | Studio Conversation Contexts | Proposed | 2026-11-14 | — | [browser transport](../../web-app/src/vendor/transport-web/src/browser-client.ts), [Studio host](../../packages/coding-agent/src/server/pages-host/server.ts) |
| [0028](0028-release-preconditions.md) | Release preconditions are mechanical: scope, evidence, ADRs, and CI verdict | Proposed | 2026-11-11 | — | [release process](../release.md), [scope gate](../../scripts/release-scope.ts) |
| [0020](0020-memory-pressure-shed-and-retention-bounds.md) | Memory pressure sheds derived render caches only; retention is bounded by measured consumer bytes | Proposed | 2026-11-11 | — | [roadmap](../roadmap.md) |
| [0002](0002-four-data-store-boundaries.md) | Four data-store boundaries: Zeta state and three external stores | Proposed | 2026-11-11 | — | [Team storage](../team-agent-mode-design.md) |

## Recent accepted decisions (since 2026-12-22)

Newest first. Earlier accepted records are in [`archive.md`](archive.md).

| ID   | Title | Status | Date | Supersedes / superseded by | Links |
| --- | --- | --- | --- | --- | --- |
| [0222](0222-team-subrooms-ordered-simulation-and-casting.md) | Team subrooms, ordered simulation rounds, big-room switch, and model casting | Accepted | 2026-12-28 | Extends [0038](0038-two-lane-agent-hierarchy.md), [0091](0091-team-agent-roles-and-coordinator.md), [0093](0093-team-message-delivery.md), [0112](0112-peer-main-sessions-no-pm-leader.md); default single room, recommend subrooms only >20 direct workers, no second scheduler | [Rooms](../../docs/rooms.md), [Team Hub](../../docs/team-hub.md), [Team rooms](../../packages/coding-agent/src/vibe/team-rooms.ts) |
| [0221](0221-personal-harness-roleplay-surface.md) | Personal Harness roleplay surface and channel-aware tools | Accepted | 2026-12-28 | Extends [0216](0216-personal-harness-chat-role-surfaces.md), [0206](0206-external-source-ingress-via-plugin-adapters.md); in-memory surface, channel capability gating, `tools.disabled` absolute, no official DB decoding | [Agent modes](../../docs/agent-modes.md), [personal harness](../../packages/coding-agent/src/personal-harness/index.ts), [tests](../../packages/coding-agent/test/personal-harness.test.ts) |
| [0220](0220-mcp-session-scoped-activation.md) | Session-scoped MCP preset activation, project opt-in, and `/design stylekit` | Accepted | 2026-12-27 | Extends [0172](0172-builtin-mcp-presets-on-demand-exposure.md); session overrides, explicit project config, StyleKit slash shortcut, active MCP names in sidebar | [MCP configuration](../../docs/mcp-config.md), [Design bridge](../../docs/design.md), [mcp_manage](../../docs/tools/mcp_manage.md) |
| [0219](0219-terminal-version-manager.md) | Zeta Terminal tool version management and explicit update checks | Accepted | 2026-12-27 | Extends [0215](0215-terminal-acp-catalog-and-thin-fetch.md), [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md); native Settings quick entry, explicit update checks, no ambient env, no auto-update | [Terminal ACP docs](../../docs/acp.md), [thin fetch](../../terminal/pkg/acp/toolfetch.go), [native settings](../../terminal/mygo-trial/native/shell/settings_integration.go) |
| [0218](0218-waiting-sequence-and-tsp.md) | Expandable waiting sequence for background jobs and its TSP roles | Accepted | 2026-12-27 | Extends [0207](0207-tui-component-system-turn-telemetry-and-whole-turn-folding.md); shared TUI/TSP tree, one data source (`wakeSources`), no new scheduler | [TUI docs](../../docs/tui.md), [wait tool](../../docs/tools/wait.md), [waiting component](../../packages/coding-agent/src/ui/dock/waiting.tsx), [tests](../../packages/coding-agent/test/ui/dock/waiting.test.tsx) |
| [0217](0217-ultra-plan-completion.md) | Ultra Plan completion: one plan entry, explicit workflow table, and Plan → Goal state | Accepted | 2026-12-27 | Extends [0207](0207-tui-component-system-turn-telemetry-and-whole-turn-folding.md), [0216](0216-personal-harness-chat-role-surfaces.md); additive workflow/origin projection, no new mode or workflow | [Plan approval](../../docs/plan-approval.md), [Agent modes](../../docs/agent-modes.md), [tests](../../packages/coding-agent/test/ultra-plan-completion.test.ts) |
| [0215](0215-terminal-acp-catalog-and-thin-fetch.md) | Zeta Terminal ACP catalog, secret references, per-panel agents, and thin self-fetch | Accepted | 2026-12-27 | Extends [0126](0126-acp-is-a-host-client.md), [0139](0139-standalone-first-serve-optional.md), [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md); no vendoring, no implicit npx, no fs/terminal client capabilities | [external agents](../acp-external-agents.md), [Terminal catalog](../../terminal/pkg/acp/catalog.go) |
| [0216](0216-personal-harness-chat-role-surfaces.md) | Personal Harness chat, role and bind surfaces | Accepted | 2026-12-27 | Extends [0092](0092-team-identity-layers.md), [0094](0094-team-persona-plugin-packs.md), [0139](0139-standalone-first-serve-optional.md); no new ModeId, no new storage | [Agent modes](../../docs/agent-modes.md), [personal harness](../../packages/coding-agent/src/personal-harness/index.ts), [tests](../../packages/coding-agent/test/personal-harness.test.ts) |
| [0214](0214-external-agent-dispatch-in-1-5-44.md) | External-agent dispatch in 1.5.44: one catalog, explicit consent, and the task closed loop | Accepted | 2026-12-26 | Extends [0126](0126-acp-is-a-host-client.md), [0139](0139-standalone-first-serve-optional.md), [0175](0175-hexagonal-team-topology.md); moves external dispatch from 2.0 to 1.5.44; no vendoring, no implicit npx, no silent capability grant | [External agents](../acp-external-agents.md), [roadmap](../roadmap.md) |
| [0213](0213-cross-session-ask-through-serve.md) | Closed and past sessions are askable through `zetacode serve`, one approved message at a time | Accepted | 2026-12-26 | Extends [0112](0112-peer-main-sessions-no-pm-leader.md), [0139](0139-standalone-first-serve-optional.md), [0166](0166-default-workspace-outbound-only-mesh.md), [0174](0174-liveness-safe-attach-and-cross-host-resume.md), [0191](0191-agent-mesh-v4-multi-root-roots.md); reuses the serve lifecycle and daemon mesh, no second scheduler, no durable offline queue | [ask_session](../../docs/tools/ask-session.md), [Agent hub](../../docs/agent-hub.md), [approval mode](../../docs/approval-mode.md) |
| [0212](0212-artifact-report-view-and-csp.md) | Artifact report view serves HTML under the strict report CSP | Accepted | 2026-12-26 | Extends [0170](0170-rich-markdown-multimodal-and-present.md); reuses the DOCX-preview CSP, no new wire node | [present docs](../../docs/tools/present.md), [artifact route](../../packages/coding-agent/src/server/web-gateway/artifacts.ts), [tests](../../packages/coding-agent/test/web-gateway-artifact-report.test.ts) |
| [0211](0211-web-search-image-inputs.md) | web_search exposes image inputs, gated by a provider capability | Accepted | 2026-12-26 | Extends [0197](0197-1-5-line-carries-1-6-scope.md); additive `SearchSource.image`, DeepSeek only | [web_search docs](../../docs/tools/web_search.md), [DeepSeek adapter](../../packages/coding-agent/src/web/search/providers/deepseek.ts), [tests](../../packages/coding-agent/test/web/search/deepseek.test.ts) |
| [0210](0210-present-report-modes.md) | present reports carry one of six modes, with present.mode as the fallback | Accepted | 2026-12-26 | Extends [0170](0170-rich-markdown-multimodal-and-present.md); tool schema and setting, no CSP change | [present docs](../../docs/tools/present.md), [html-report skill](../../skills/official/html-report/SKILL.md), [tests](../../packages/coding-agent/test/present-tool.test.ts) |
| [0209](0209-progressive-first-prompt.md) | Interactive main sessions start with a progressive first prompt | Accepted | 2026-12-26 | Extends [0197](0197-1-5-line-carries-1-6-scope.md); prefix-bound models and resumed transcripts never start core | [system prompt customization](../../docs/system-prompt-customization.md), [session tools](../../packages/coding-agent/src/session/session-tools.ts), [tests](../../packages/coding-agent/test/progressive-prompt.test.ts) |
| [0208](0208-sdk-count-tokens-embedded-tokenizer.md) | SDK countTokens counts with the embedded tokenizer and accepts the DeepSeek V4 alias | Accepted | 2026-12-26 | Extends [0197](0197-1-5-line-carries-1-6-scope.md); keeps the catalog `ModelTokenizer` union frozen | [models docs](../../docs/models.md), [SDK docs](../../docs/sdk.md), [pi-ai tokenizer](../../packages/ai/src/tokenizer.ts), [tests](../../packages/ai/test/tokenizer.test.ts) |
| [0205](0205-terminal-layouts-tiled-sidebar-studio.md) | Terminal layouts: Tiled, Sidebar, Studio | Accepted | 2026-12-25 | Amends [0200](0200-terminal-rail-agent-section.md); extends [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md); Floating and Dock reserved | [Left rail](../../terminal/mygo-trial/native/shell/left_rail.go), [layout state](../../terminal/mygo-trial/native/shell/layout.go), [MyGo trial README](../../terminal/mygo-trial/README.md), [serve web pages](../../docs/zeta-serve-web.md) |
| [0203](0203-session-history-page.md) | Session history page: sessions, tree, context, trajectory and rewind in one place | Accepted | 2026-12-25 | Extends [0181](0181-unified-inspect-page-and-trajectory-viewer.md); keeps `/resume` and Ctrl+R standalone | [Session history](../../docs/session-history.md), [page shell](../../packages/coding-agent/src/ui/overlays/panels/inspect-screen.tsx) |
| [0202](0202-session-delete-retains-usage-explicit-erase.md) | Session delete keeps usage; full usage erase is explicit and step-up gated | Accepted | 2026-12-25 | Extends [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md), [0200](0200-terminal-rail-agent-section.md), [0201](0201-remote-endpoint-device-auth.md); the rail stays read-only | [Session docs](../../docs/session.md), [serve web pages](../../docs/zeta-serve-web.md), [Resume page](../../terminal/frontend/zeta-pages/ResumePage.tsx) |
| [0200](0200-terminal-rail-agent-section.md) | Terminal rail: one rail, two sections, and an embeddable Agents list | Accepted | 2026-12-25 | Extends [0119](0119-mygo-isolated-terminal-host.md), [0124](0124-terminal-1-5-25-mygo-host.md), [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md); keeps tabs horizontal and the rail read-only; amended by [0205](0205-terminal-layouts-tiled-sidebar-studio.md) | [serve web pages](../../docs/zeta-serve-web.md), [Resume rail](../../terminal/frontend/zeta-pages/ResumePage.tsx) |
| [0198](0198-mode-aware-cwd-and-tab-ownership.md) | Mode-aware cwd switching and single-owner tab layers | Accepted | 2026-12-24 | Extends [0139](0139-standalone-first-serve-optional.md), [0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md), [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md) | [Tab layers](../agents/surface/tab-layers.md) |
| [0197](0197-1-5-line-carries-1-6-scope.md) | The 1.5 line carries the former 1.6.0 scope; Terminal stays dormant | Accepted | 2026-12-24 | Supersedes ADR-0162 scope placement only; ADR-0161 clean-history moves to the 2.0 gate | [release](../release.md) |
| [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md) | Terminal owns its session selector and TSP page layer; Zeta Resume stays separate | Accepted | 2026-12-24 | Extends [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [0160](0160-terminal-native-go-ui.md), [0116](0116-tsp-zeta-host-not-tern-parity.md) | [Session selector](../../terminal/mygo-trial/native/shell), [TSP page lifecycle](../../terminal/mygo-trial/native/shell/tsp_integration.go), [Zeta resume picker](../../packages/coding-agent/src/cli/session-picker.tsx), [Requirements ledger](../requirements-ledger.md) |
| [0195](0195-remote-ssh-managed-tunnel-and-host-registry.md) | Remote SSH hosts use managed loopback tunnels and SSH-trust endpoint policy | Accepted | 2026-12-23 | Extends [0125](0125-zetacode-host-owns-sessions.md), [0139](0139-standalone-first-serve-optional.md), [0174](0174-liveness-safe-attach-and-cross-host-resume.md); implements first REQ-224 slice | [Remote registry](../../packages/coding-agent/src/remote/registry.ts), [tunnel](../../packages/coding-agent/src/remote/tunnel.ts), [Remote CLI](../../packages/coding-agent/src/commands/remote.ts), [MyGo UI](../../terminal/mygo-trial/native/shell/remote_ssh.go), [Remote docs](../../docs/remote-workspaces.md) |
| [0194](0194-in-app-update-page-restore-and-progress.md) | In-app update page owns install progress and restore in TUI and TSP | Accepted | 2026-12-23 | Extends [0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md); keeps [0193](0193-npm-scope-migration-to-linxira-at-2-0.md) 2.0 scope migration separate | [Start screen](../../packages/coding-agent/src/ui/start-screen/start-screen.tsx), [auto-update worker](../../packages/coding-agent/src/cli/auto-update.ts), [update CLI](../../packages/coding-agent/src/cli/update-cli.ts), [TSP host](../../terminal/frontend/app/view/term/tsp/) |
| [0193](0193-npm-scope-migration-to-linxira-at-2-0.md) | NPM package scope moves to `@linxira` at 2.0; `@linxiraos` remains a reserved legacy scope | Accepted | 2026-12-23 | Extends [0192](0192-gemini-native-wire-format-at-auth-gateway.md) release/trusted-publisher work; keeps 1.x on the legacy scope | [npm organization rename policy](https://docs.npmjs.com/renaming-an-organization), [npm organization `linxira`](https://www.npmjs.com/settings/linxira/packages), [release policy](../release.md) |
| [0192](0192-gemini-native-wire-format-at-auth-gateway.md) | Auth-gateway accepts native Gemini `generateContent` and `streamGenerateContent` | Accepted | 2026-12-23 | Extends the auth-gateway format routes; keeps [0139](0139-standalone-first-serve-optional.md) and broker-backed credential isolation | [Auth gateway](../../docs/auth-broker-gateway.md), [gateway server](../../packages/ai/src/auth-gateway/server.ts), [Gemini wire types](../../packages/ai/src/providers/google-types.ts), [Gemini gateway tests](../../packages/ai/test/auth-gateway-gemini.test.ts) |
| [0191](0191-agent-mesh-v4-multi-root-roots.md) | Agent mesh v4 advertises every live top-level root and binds only real owners | Accepted | 2026-12-23 | Extends [0112](0112-peer-main-sessions-no-pm-leader.md) and [0139](0139-standalone-first-serve-optional.md); keeps workspace mesh gears from [0166](0166-default-workspace-outbound-only-mesh.md) | [Agent hub](../../docs/agent-hub.md), [read tool](../../docs/tools/read.md), [write tool](../../docs/tools/write.md), [mesh protocol](../../packages/coding-agent/src/irc/mesh-protocol.ts), [mesh link](../../packages/coding-agent/src/irc/mesh-link.ts) |
| [0190](0190-omp-19-8-7-19-8-9-migration-for-1-5-37.md) | OMP 19.8.7–19.8.9 migration for 1.5.37 includes model data and selective presentation adaptation | Accepted | 2026-12-22 | Narrows [0115](0115-upstream-reference-manual-implementation.md) for the 1.5.37 batch only; keeps [0108](0108-omp-19-3-product-fork.md) and [0162](0162-release-order-clean-main-mygo-team-tsp.md) | [Manual implementation ledger](../upstream-manual-implementations.md), [settings](../../docs/settings.md), [Zeta features](../../docs/zeta-features.md) |
| [0189](0189-sculta-mcp-preset.md) | Built-in Sculta MCP preset and agent-toggleable modeling setup | Accepted | 2026-12-22 | Supersedes decision 4 and no-auto-install-from-preset clauses of [0176](0176-sculta-3d-modeling-integration.md); extends [0172](0172-builtin-mcp-presets-on-demand-exposure.md) and [0173](0173-agent-design-bridge-and-designer-toggle.md) | [MCP configuration](../../docs/mcp-config.md), [mcp_manage](../../docs/tools/mcp_manage.md), [Settings](../../docs/settings.md), [Zeta features](../../docs/zeta-features.md), [Design bridge](../../docs/design.md) |
| [0188](0188-terminal-built-in-document-views.md) | Terminal built-in documents stay local, bounded, and block-scoped | Accepted | 2026-12-22 | Extends [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md); no document backend/sync | [Document ADR](0188-terminal-built-in-document-views.md), [Native shell](../../terminal/mygo-trial/native/shell) |
| [0187](0187-terminal-resource-scopes-and-hard-limits.md) | Terminal resource scopes: honest per-terminal hard limits where the OS supports them | Accepted | 2026-12-22 | Extends [0185](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md); preserves [0163](0163-terminal-release-deferred-until-zeta-code-2-0.md) publication gates | [Resource ADR](0187-terminal-resource-scopes-and-hard-limits.md), [System monitor](../../terminal/mygo-trial/native/sysmon), [Shell controller](../../terminal/pkg/blockcontroller/shellcontroller.go) |
| [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md) | Zeta Terminal 1.6.0 shell IA, cwd/file-tree sync, and full/pure packaging | Accepted | 2026-12-22 | Extends [0185](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md) and [0160](0160-terminal-native-go-ui.md); updates the packaging/1.6.0 direction while preserving [0163](0163-terminal-release-deferred-until-zeta-code-2-0.md) publication gates | [Terminal shell](../../terminal/mygo-trial/native/shell), [packager](../../scripts/package-terminal-mygo.ts), [Terminal README](../../terminal/README.md) |
| [0185](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md) | Zeta Terminal native shell: Tern-inspired chrome, tear-out windows, tray lifecycle, settings catalog, and live performance | Accepted | 2026-12-22 | Extends [0160](0160-terminal-native-go-ui.md) and [0124](0124-terminal-1-5-25-mygo-host.md); keeps TSP contracts and [0163](0163-terminal-release-deferred-until-zeta-code-2-0.md) release rules unchanged | [User guide](../../terminal/mygo-trial/guide/user-guide.md), [MyGo host](../../terminal/mygo-trial/native_host.go), [Move APIs](../../terminal/pkg/wcore/move.go), [Performance view](../../terminal/mygo-trial/native/shell/performance_view.go) |

## Statuses

| Status         | Meaning                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| **Proposed**   | Under discussion and not decided. The ADR must say what evidence or decision would settle it.               |
| **Accepted**   | Committed. The decision is binding until a later ADR supersedes it.                                          |
| **Superseded** | Replaced by a later ADR. The old body stays intact; its status and links point at the replacement.           |
| **Deprecated** | No longer followed, but not replaced by a single decision (for example the whole surface was retired).       |

An **Accepted ADR is immutable**. Do not rewrite its context or decision to match
a newer choice. Change the decision by writing a new ADR that supersedes it, then
update only the old ADR's status and links.

## Decision ownership

`Deciders` records who actually decided. The owner decides product, contract,
security, release and owner-visible behavior; an agent may investigate and draft
but must not mark those decisions Accepted without an explicit owner decision.
An agent may record an implementation decision it was delegated, naming itself
as decider. A conflict is resolved by the owner's later instruction: write a new
ADR that supersedes the old one, and never rewrite an Accepted body to imply the
owner always agreed. If the old record contains a false attribution, supersede
it with a correction ADR and keep the historical body intact.

## When an ADR is required

Write one when a decision changes:

- architecture layering or process/runtime boundaries;
- a public API, tool schema, CLI, or wire/HTTP contract;
- a data model, persistence format, or cross-system data ownership;
- a security or authorization boundary (trust levels, credentials, admin scope);
- a dependency, license, or attribution obligation that becomes a product commitment;
- an irreversible or hard-to-reverse migration;
- release scope: what ships, what is deferred, or what becomes a compatibility promise.

Do not write one for bug fixes, renames, formatting/style changes, or behavior-preserving
refactors. A refactor needs an ADR only when it changes one of the contracts above.

## Index maintenance

Every ADR has exactly one index row in either this file or [`archive.md`](archive.md).
Add new rows here. Move an `Accepted` row to `archive.md` once it is older than the
recent window, and keep `Proposed` rows here until their status changes. Completed
history is never deleted from the archive.

| Location | Scope |
| --- | --- |
| `README.md` | all `Proposed` decisions + recent accepted decisions |
| [`archive.md`](archive.md) | older accepted + superseded + deprecated decisions |

## File and numbering rules

- One decision per file: `NNNN-<lowercase-kebab-slug>.md`, zero-padded to four digits.
- Numbering is a stable identifier, not a dense sequence. Choose an ID greater
  than every existing ID; gaps are allowed and MUST NOT be backfilled with a
  placeholder ADR. Never reuse, renumber, or delete an ID, including an Accepted
  one.
- Every ADR carries `Status`, `Date`, `Deciders`, and `Links` metadata, plus
  `Context`, `Decision`, `Consequences`, `Alternatives`, and `Links` sections.
- Add the index row in the same change as the ADR. The guard rejects an ADR
  without an index row (README or archive), an index row without a file,
  duplicate IDs or filenames, a non-increasing or reserved ID, a malformed
  filename, and an empty placeholder. It does not require contiguous numbering:
  `0001, 0002, 0005` passes.
- Link real PRs, docs, tests, and assets. Never invent a SHA, PR number, or
  external repository detail. If a fact is unknown, say so in the ADR and keep
  the status **Proposed**.

The template is [template.md](template.md). Run `bun run check:adr` after editing.
