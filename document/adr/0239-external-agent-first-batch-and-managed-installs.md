# 0239. First-batch external agents and explicit managed installation

- **Status:** Accepted
- **Date:** 2026-12-30
- **Deciders:** Zeta owner (2026-12-30 direction: audit Team/subagent third-party dispatch against DSH Go, prioritize the first batch OMP / Pi / DSH / Antigravity / OpenAI Codex / Anthropic Claude, and manage installs like ORCA / CC Switch over the long term)
- **Links:** [0214](0214-external-agent-dispatch-in-1-5-44.md), [0215](0215-terminal-acp-catalog-and-thin-fetch.md), [0219](0219-terminal-version-manager.md), [0126](0126-acp-is-a-host-client.md), [0139](0139-standalone-first-serve-optional.md), [external agents](../acp-external-agents.md)

## Context

ADR-0214 landed a catalog, consent/audit, credential broker, explicit
launcher, and the task closed loop. It deliberately did not install agents or
manage their versions. A comparison against the owner-provided DSH Go reference
clone (`temp/refs/dsh-Go`) found three concrete gaps:

1. DSH Go launches DeepSeek Harness as `dsh --profile acp`, while Zeta's
   catalog still passed `dsh acp`; it also installs both
   `@earendil-works/pi-coding-agent` and `pi-acp` for Pi, while Zeta's catalog
   listed only `pi-acp`.
2. DSH Go has explicit backend installation/update state (`agent-install.js`
   for Codex, Pi, Antigravity and Claude) and a long-lived agent host
   (`runtime/agent-host/`) that owns sessions, cancellation, queues, history
   and reconnectable clients. Zeta currently has one-shot task dispatch and no
   user-facing install/update/remove command.
3. ORCA/CC Switch style tools manage an agent catalog and its install state
   over time; Zeta's catalog metadata was detection-only and could not explain
   how to install or update an exact package set.

## Decision

1. **First batch.** Codex, Claude, Antigravity, OMP, Pi and DeepSeek Harness
   are the first-batch agents (`firstBatch: true`). Existing OpenCode and
   Gemini CLI entries remain valid catalog entries but are not widened in this
   slice; ORCA, CC Switch and DSH Go remain hosts/managers, never dispatch
   targets.
2. **Align launch recipes with DSH Go.** DeepSeek Harness uses
   `dsh --profile acp` and the `@deepseek-ai/dsh` npm package. Pi installs both
   `@earendil-works/pi-coding-agent` and `pi-acp`. Antigravity uses `agy acp`
   and its official installer guidance; OMP uses its official release/installer
   guidance. Launches still never invoke `npx`.
3. **Explicit managed installs.** `zetacode agents external list|install|update|remove`
   manages npm-backed agents under `~/.zeta/agent/external-agents/<id>`
   (overridable with `ZETA_EXTERNAL_AGENTS_DIR`). Install/update must be named
   explicitly with `--yes`, pins the catalog package/version set, installs into
   a staging directory, verifies the expected ACP binary, and atomically swaps
   with rollback. Removal deletes only the managed tree; global/PATH installs
   are untouched. Official vendor installers are returned as explicit
   instructions, never downloaded or executed implicitly.
4. **Detection order.** Explicit `<AGENT>_PATH` override, then Zeta's managed
   tree, then `PATH`. Consent, audit, credential references and the private-env
   launch contract from ADR-0214 are unchanged.
5. **Long-lived Team workers are a separate slice.** Zeta's current persistent
   Vibe/Team workers are internal `AgentSession`s; DSH Go's host-owned ACP
   sessions are the reference for making a resident/long-term subagent a
   third-party agent. That requires a host-owned ACP session manager and Team
   worker integration and is not claimed by this ADR's installation slice.

## Consequences

- Users can inspect detected/managed agents and explicitly install or remove
  managed npm adapters without mutating their global npm toolchain.
- DSH/Pi launch and install recipes no longer drift from the DSH Go reference.
- Team main can continue dispatching one-shot external workers through the
  existing `task` contract; resident external workers remain a follow-up.
- The catalog records package/version pins and official-installer references;
  tests must cover both the catalog and the staged install/rollback path.

## Alternatives

- **Detect-and-install automatically.** Rejected: violates the explicit-install
  rule, mutates user toolchains, and makes launch behavior depend on hidden
  network operations.
- **Invoke `npx`/`pnpm dlx` at launch.** Rejected: non-reproducible, bypasses
  pinned versions and consent, and leaks ambient environment assumptions.
- **Pretend resident external Team workers already work.** Rejected: current
  `vibe_spawn` creates internal `AgentSession` workers; pretending otherwise
  would hide missing session ownership, reconnect, and cancellation contracts.
- **Copy DSH Go code.** Rejected: upstream/reference logic is read-only; Zeta
  implements equivalent observable behavior with Zeta tests.

## Links

- [ADR-0214](0214-external-agent-dispatch-in-1-5-44.md) — external-agent
  dispatch, broker, consent, and private-env launch contract.
- [ADR-0215](0215-terminal-acp-catalog-and-thin-fetch.md) — Terminal ACP
  catalog and thin fetch.
- [ADR-0219](0219-terminal-version-manager.md) — Terminal version manager.
- [ADR-0126](0126-acp-is-a-host-client.md) — ACP client capability boundary.
- [ADR-0139](0139-standalone-first-serve-optional.md) — standalone-first /
  optional serve boundary.
- [External ACP inventory](../acp-external-agents.md).
- Code: `packages/coding-agent/src/external-agents/`,
  `packages/coding-agent/src/cli/agents-cli.ts`,
  `packages/coding-agent/test/external-agents-install.test.ts`.
- Docs: `docs/acp.md`, `document/roadmap.md`.

## Non-goals

- No vendoring, no implicit `npx`, no automatic install during detection/panel
  opening/session creation.
- No global npm mutation, no automatic vendor-script execution.
- No second scheduler or second session store; no claim that resident
  third-party workers are supported until the host-owned ACP session slice lands.
