# 0242. Stable agent loop, extension-based customization, and optional external agents

- **Status:** Proposed
- **Date:** 2026-12-30
- **Deciders:** Zeta owner (2026-12-30 discussion: agent loops and hook insertion are commodity; a "custom loop" layer is conceptually wrong; workflow/harness customization belongs in existing extension/plugin/hook surfaces; optional external agents are separate runtimes; fallback must stay on Zeta's own stable core; Terminal one-click Safe Mode is required)
- **Links:** [ADR-0156](0156-safe-mode-core-tools.md), [ADR-0158](0158-builtin-example-plugin-and-self-evolution.md), [ADR-0178](0178-session-scoped-plugins-and-managed-plugin-page.md), [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md), [ADR-0227](0227-plugin-workspace-scoped-activation.md), [ADR-0234](0234-clean-subagent-prompt-mode.md), [ADR-0239](0239-external-agent-first-batch-and-managed-installs.md), [ADR-0240](0240-persistent-external-acp-sessions-and-vibe-workers.md), [ADR-0243](0243-recovery-safe-mode.md), [Plugins](../../docs/plugins.md), [Extensions](../../docs/extensions.md), [Plugin system](../plugin-system.md)

## Context

The owner asked to compare Zeta, DeepSeek Harness (DSH), the Zeta plugin
model, and Pi Agent, and whether loop replacement is worth productizing.

Findings:

- **The base loop is commodity.** Every mainstream agent runs the same
  model-directed cycle: build context/prompt → call model → parse tool calls →
  execute tools → append results → repeat until stop. Zeta
  (`packages/agent/src/agent-loop.ts`), Pi, Claude Agent SDK, OpenAI Agents
  SDK, and most frameworks share this shape; differences are in hooks,
  orchestration, state/durability, permissions, and product integration, not a
  superior loop algorithm.
- **Hook insertion is also similar.** Pi/Zeta-style extensions intercept
  input, system prompt, context messages, provider payload/response, finalized
  assistant text, tool calls/results, session/compaction/subagent lifecycle,
  plan review, MCP notifications, user shell, and cache decisions. Claude Agent
  SDK exposes `PreToolUse`/`PostToolUse`-style hooks; DSH exposes Cordis
  waterfalls/guards around the same loop.
- **Zeta hook depth today:** `input`, `before_agent_start`, `context`,
  `before_provider_request`/`after_provider_response`, `assistant_message`,
  `tool_call` (block/revise input/context), `tool_result` (patch
  content/details/isError/context), session switch/branch/compaction/tree/
  shutdown gates, `session.compacting`, `session_stop`, `before_subagent_spawn`,
  plan review, mode/agent view, MCP notifications, user bash/python, cache
  warming; tools/providers/commands can be registered or overridden. They do
  **not** replace turn/step scheduling, retry/compaction state machine,
  steering/follow-up queue semantics, tool batch concurrency, or abort state.
- **DSH's loop-as-plugin is architectural ideology, not a proven loop
  advantage.** Cordis services/reversible effects/profiles make composition
  powerful, but normal features still attach to waterfalls/guards; loop
  replacement adds plugin conflict, self-modification, debugging, and
  migration cost. "Hot-swappable loop" does not make a production workflow
  better by itself.
- **A "custom loop" feature is conceptually wrong for Zeta.** A different
  workflow/harness is built from existing extensions/plugins/hooks, tools,
  subagents, prompts, and workflows (Pi-style extension surface); a wholly
  different runtime is an external agent process (ACP or user-launched), not
  a Zeta loop API. Most users never need to replace the loop; a mandatory
  five-layer model would be over-designed.
- **Owner direction:** keep the stable core as the only fallback; build custom
  behavior through extensions/plugins/hooks; optional external agents are
  separate integrations, not a loop-replacement platform; Terminal needs
  one-click Safe Mode. External repair is user-launched outside Zeta (not via
  Zeta ACP/catalog).

## Decision

Adopt a **minimal two-surface model plus optional external agents**:

1. **Stable core loop (fixed; the only fallback).**
   - `packages/agent` + `AgentSession` + `sdk.ts` remain the fixed in-process
     loop and first-party host hooks (TTSR, advisors, loop guards, memory,
     Team/Vibe, etc.).
   - No in-process third-party loop replacement, no plugin loop API, no
     "custom loop" product feature.
   - Recovery Safe Mode (ADR-0243) and every fallback run this own stable
     core. External agents are never a fallback prerequisite or hidden
     automatic failover.

2. **Extension surface (existing Pi-style extensions/plugins + incremental
   hardening).**
   - Workflow/harness customization belongs here: hooks, tools, commands,
     providers, skills, declarative manifests/panels, subagents, eval/script
     tools, MCP, and existing Team/Vibe/Personal Agent surfaces.
   - Keep the current plugin manifest/lockfile/marketplace/dev lifecycle; do
     not introduce a mandatory worker/child isolation runtime or a layered
     tier system by default.
   - Add only concrete low-cost hardening where it prevents real breakage:
     - per-plugin atomic load/rollback (no partial plugin surface on module
       failure);
     - namespaced/unique tool/command/provider IDs and deny built-in shadowing
       by default (explicit consent for overrides);
     - `plugin doctor` reports conflicts, malformed lockfiles, and load errors;
     - dev reload unwinds timers/listeners/process-wide fallbacks;
     - declarative manifest/panels/skills remain the recommended default for
       simple UI/data/config plugins.
   - Keep plugin-page origin/write-API boundary and docs correction as a
     separate concrete security fix; no new runtime for it.

3. **Optional external agents (separate runtimes, not loop customization).**
   - If a user truly needs a different runtime/loop, use an external agent:
     - external ACP agent (OMP/DSH/Pi/Codex/Claude/Antigravity) through the
       existing catalog/launcher/credential broker/persistent session;
     - a user-built or main-agent-authored external agent/process/adapter.
   - This is an integration/escape hatch, not a Zeta "custom loop" feature;
     explicit selection/consent; no auto-install, no `npx`, no `process.env`
     forwarding, no secret copy; confined cwd; no hidden failover.
   - **Repair is separate:** if the user wants an external agent to repair
     Zeta, the user starts that agent themselves (its own CLI or desktop app)
     and repairs Zeta from outside; Zeta does not launch/connect via its
     ACP/catalog for repair. Zeta only provides Safe Mode and redacted
     diagnostics/repair notes.

4. **Recovery Safe Mode stays orthogonal and always available.** Terminal
   one-click entry and `zetacode safe-mode` use the stable core.

## Consequences

- Normal users see no new tier machinery, worker runtime, or loop-replacement
  API; existing extensions/plugins keep working with incremental conflict/
  rollback hardening.
- Workflow customization stays at the hook/extension/workflow layer, which is
  where it belongs; a fundamentally different runtime is an external agent.
- Any recovery/fallback path depends only on Zeta's own stable core.
- Residual risk: legacy in-process plugins still run with session privileges;
  mitigation is atomic load/conflict/rollback rules and Safe Mode, not a new
  sandbox. If evidence later requires isolation, a future ADR can add it
  without changing the loop/extension boundary.

## What settles this ADR

Owner accepts or amends the minimal model: fixed stable loop + extension-based
customization + optional external agents. No decision is needed now on worker
isolation or loop replacement; both are rejected/deferred unless evidence
requires them.

## Alternatives

- **Mandatory five-layer model (L0–L4)** — rejected as over-designed: loops
  and hooks are commodity; most users never need custom loops or isolated code
  plugins.
- **Allow in-process loop plugins (DSH-style)** — rejected: no proven loop
  advantage, high conflict/self-modification risk; different runtimes belong
  in external processes.
- **Expose a "custom loop" API/product surface** — rejected: custom
  workflows/harnesses are built from existing extensions/plugins/hooks; loop
  replacement is not a user need worth a product contract.
- **Force everything declarative / remove plugins** — rejected: existing
  tools/providers/UI need executable extensions; keep the surface with
  incremental hardening.
- **Rely on external agents as fallback/repair** — rejected: fallback must be
  Zeta's own stable core; external repair is user-launched outside Zeta.
- **Auto-install or auto-failover external agents** — rejected: explicit
  consent, private env, and audit remain required.

## Links

- [ADR-0243 Recovery Safe Mode](0243-recovery-safe-mode.md)
- `packages/agent/src/agent-loop.ts`, `packages/coding-agent/src/sdk.ts`,
  `packages/coding-agent/src/extensibility/extensions/runner.ts`,
  `packages/coding-agent/src/extensibility/plugins/loader.ts`
- [Plugins](../../docs/plugins.md), [Extensions](../../docs/extensions.md),
  [Extension loading](../../docs/extension-loading.md),
  [Agent-authored plugins](../agent-authored-plugins.md)
- Public references: [DSH architecture](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md),
  [DSH Cordis primer](https://deepseek-harness.github.io/deepseek-harness/en/reference/cordis-primer),
  [Pi How Pi Works](http://docs.earendil.com/pi/latest/how-pi-works),
  [Pi Extensions](https://pi.dev/docs/latest/extensions),
  [Arize agent framework comparison](https://arize.com/ai-agents/agent-frameworks/),
  [Harness engineering comparison](https://harness-engineering.ai/blog/best-ai-agent-harnesses-compared/)
