# 0243. Recovery Safe Mode for Zeta, Terminal, and Linux

- **Status:** Accepted
- **Date:** 2026-12-30
- **Deciders:** Zeta owner (2026-12-30 direction: strengthen Safe Mode into a one-click self-maintenance/attack-resistance mode in Terminal and Zeta, with OMP/DeepSeek Harness fallback and Linux/Linxira OS integration)
- **Links:** [ADR-0156](0156-safe-mode-core-tools.md), [ADR-0158](0158-builtin-example-plugin-and-self-evolution.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0087](0087-tui-ensures-machine-host.md), [ADR-0239](0239-external-agent-first-batch-and-managed-installs.md), [ADR-0240](0240-persistent-external-acp-sessions-and-vibe-workers.md), [ADR-0242](0242-extension-trust-tiers-and-custom-agent-loop.md), [Safe mode CLI](../../docs/cli-reference.md), [Daemon](../../docs/daemon.md)

## Context

Zeta has a launch-time `--safe-mode` flag (ADR-0156): four core tools, no
extensions/plugins/hooks/MCP/LSP/skills/rules/context, and subagent
inheritance. It is a strong launch policy but not a recovery system:

- no `zetacode safe-mode` subcommand, persistent marker, read-only mode,
  backup/quarantine/restore, or diagnostics bundle;
- Terminal always launches `zetacode acp` with fixed args and has no Safe Mode
  action or recovery window; tray Restart repeats identical args;
- `zetacode acp --safe-mode` is ignored in default host mode because the host
  creates sessions without carrying Safe Mode;
- Safe Mode still resolves discovered `SYSTEM.md`/templates, `--tools` can
  re-admit powerful built-ins, and dev plugin runtime wiring is not explicitly
  disabled;
- plugin `doctor` checks entry/manifest drift but does not import-test, and a
  malformed lockfile silently reads as empty;
- Linux deb/rpm/AUR packages ship no systemd user unit, despite docs claiming
  package hooks; Linxira OS integration is limited to Terminal login
  autostart;
- OMP/DSH/Pi external agents exist with explicit consent, credential broker,
  private env, and managed installs, but are not wired as a repair/fallback
  path; Terminal's DSH catalog still uses `dsh acp` instead of
  `dsh --profile acp`.

The owner wants one-click Safe Mode in Terminal and Zeta that keeps the
system repairable and resists attack. Recovery always uses Zeta's own stable
core. If a user wants an external repair assistant (OMP, DeepSeek Harness,
Pi, Codex, Claude, etc.), the user starts that external agent themselves
(its own CLI or desktop app) and repairs Zeta from the outside; Zeta does not
launch, connect to, or manage it through Zeta's ACP/external-agent catalog or
launcher. Zeta only provides Safe Mode, recovery state, and a redacted
diagnostics bundle/repair notes for the user to hand to that external agent.

## Decision

1. **Global-only Safe Mode state.** Add `~/.zeta/safe-mode.json` (0600,
   atomic write; never read from project `.zeta`) plus `ZETA_SAFE_MODE=1`.
   Fields include `enabled`, `reason`, `createdAt`, `source`
   (`cli|terminal|systemd|doctor`), optional `readOnly`/`expiresAt`. CLI:
   `zetacode safe-mode on|off|status [--json] [--read-only] [--reason]` (alias
   `recovery` optional). `off` is always available to avoid lockout; explicit
   `--no-safe-mode` is an operator override only. Startup checks the marker/env
   before settings and plugin discovery.

2. **Safe Mode contract.** In Safe Mode: no extensions/plugins/hooks/MCP/LSP/
   skills/rules/context files/discovered system-prompt overrides/custom
   providers; plugin inventory stays visible read-only for repair; dev plugin
   runtime is off; `--tools` cannot re-admit unsafe built-ins (`eval`, `task`,
   `plugin_manager`, etc.) without an explicit owner opt-in; a read-only mode
   exposes a safe diagnostic tool subset and denies mutating shell actions.
   Safe Mode never silently mutates persisted plugin enablement or deletes
   user files. ACP/serve host sessions honor the marker; Terminal's default
   host-mode launch uses a restricted session option or an explicit
   `zetacode acp --standalone --safe-mode` recovery session.

3. **Repair flow and rollback.** `zetacode safe-mode` supports
   `--repair`/`--bundle`/`--profile`/`--agent` flows: static diagnostics
   (config, lockfile schema, plugin inventory/doctor, load errors, backend
   doctor, update restore point, daemon/systemd state), timestamped backup
   under `~/.zeta/recovery/<timestamp>/` (exclude/redact auth, `.env`, raw
   keys), non-destructive quarantine (disable/rename broken plugin or dev
   plugin into a quarantine directory), restore/rollback, and a redacted
   diagnostics tar. Malformed lockfiles are reported, not silently treated as
   empty. No root; user-level files/units only.

4. **Terminal one-click Safe Mode and Recovery window.** Add tray
   `Safe Mode…` / `Exit Safe Mode`, Settings → Manage → Recovery, and a
   Recovery window on wavesrv/CLI startup failure with Retry, Start Safe
   Mode, Open Logs, Run Doctor, Export diagnostics / Copy repair notes, Reset
   profile prefs, Quit. Do not add a Zeta-launched “Repair with OMP/DSH”
   action or ACP repair handoff: the user starts the external repair agent
   themselves outside Zeta. Terminal writes its profile marker and propagates
   `ZETA_SAFE_MODE`/`--safe-mode` to wavesrv and spawned `zetacode`/ACP panes;
   Restart respects Safe Mode, with explicit Restart normally after exit. Keep
   the Terminal client-only boundary: it never silently starts serve/IM/2FA.

5. **Maintenance/fallback agents.** Recovery and Safe Mode always run
   Zeta's own stable core (fixed loop + core tools) as the only fallback;
   external repair agents are optional **user-launched** assistants outside
   Zeta, never a prerequisite or hidden automatic failover. Zeta does not use
   its external-agent catalog, launcher, credential broker, private env, or
   ACP session to start a repair agent, and does not forward `process.env`,
   secrets, or workspace contents to one. Zeta may export a redacted
   diagnostics bundle and print/copy repair instructions (including commands
   the user may run in their own external agent); workspace edits by the
   external agent happen under the user's own control outside Zeta. Align DSH
   catalog recipes (`dsh --profile acp`) across core and Terminal for normal
   external-agent use, not as a repair launcher.

6. **Linux / Linxira OS integration.** Linux is first-class; Windows remains
   second-class. deb/rpm/AUR ship user-level systemd unit templates (not
   auto-enabled) for `zetacode-daemon` and a Safe Mode fallback unit;
   `OnFailure=`/integrity check may start a restricted maintenance serve when
   the normal backend fails. Reuse `isLinxiraOS` for an explicit, opt-out
   Recovery desktop entry/consent, user XDG only (no `/etc/xdg`, no root).
   Provide a joint-debug bundle/commands (`backend doctor --json`, `plugin
   doctor --json`, `safe-mode status --json`, systemd/journal logs, serve
   registry, update restore point) and a read-only, consent-gated Crash Watch
   diagnostic stream; `linxira-crash investigate` only after confirmation.

7. **Attack resistance.** Safe Mode never imports plugin code; the marker is
   user/CLI/Terminal-only and not mutable by agent `plugin_manager`; repair
   diagnostics/backups redact secrets; `--offline` is not a network firewall
   (document OS/network isolation for high-assurance repair); integrity checks
   cover lockfile schema, manifest containment, update restore SHA-256, and
   loopback-only serve identity.

8. **Staged delivery.**
   - **P0 — core:** global marker/env, `zetacode safe-mode on|off|status`
     (read-only option), startup/loader/sdk/host-mode propagation, Safe Mode
     prompt/tool/dev-runtime hardening, tests.
   - **P1 — repair:** backup/quarantine/restore, plugin doctor static
     integrity + malformed lockfile reporting, redacted diagnostics bundle +
     repair notes/instructions for user-launched external agents, catalog
     parity (no Zeta ACP repair launcher).
   - **P2 — Terminal/Linux:** tray Safe Mode + Recovery window + Settings →
     Recovery (Export diagnostics/Copy repair notes; no Repair with OMP/DSH
     launcher), env propagation to wavesrv/ACP, Linux packaging user unit
     templates + `OnFailure` fallback, Linxira Recovery entry/consent, joint
     debug runbook, read-only Crash Watch contract.

## Consequences

- Users get a reliable one-click way out of broken plugin/self-modification
  states without deleting data or relying on hidden external authority.
- Safe Mode becomes a testable contract across CLI/TUI/ACP/serve/Terminal;
  Linux packaging and systemd failure handling gain a real maintenance path.
- Costs: marker/CLI/loader/main/sdk/ACP changes, backup/quarantine storage,
  Terminal Go recovery UI, Linux package templates, and tests. `--safe-mode`
  remains a launch flag; the marker is an additive recovery layer.
- The global marker affects all sessions in the profile; per-session recovery
  remains an explicit option where needed, and `off`/Terminal exit prevents
  lockout.

## Alternatives

- **Keep only `--safe-mode` launch flag** — rejected: no recovery from
  Terminal, ACP host mode, or broken config/plugin lockfile.
- **Let Terminal silently start a normal serve/agent in Safe Mode** — rejected:
  violates Terminal client-only/ADR-0139 boundary and can repeat the failure.
- **Auto-delete broken plugins** — rejected: destructive; quarantine/backup is
  reversible.
- **Hidden automatic fallback to OMP/DSH** — rejected: external agents have
  their own permissions and write behavior; external repair is user-launched
  outside Zeta, not an automatic or ACP-managed path.
- **Zeta launches/connects an external repair agent via its ACP/catalog** —
  rejected: repair is outside Zeta's runtime; user starts the external agent
  and decides what to share; Zeta only provides Safe Mode and redacted
  diagnostics/instructions.
- **Require root/system-wide service** — rejected: user-level XDG/systemd
  units preserve least privilege and Linxira opt-out semantics.
- **Treat `--offline` as network isolation** — rejected: it is model-routing
  policy, not a firewall.

## Links

- [ADR-0156 Safe mode core tools](0156-safe-mode-core-tools.md)
- [ADR-0242 Extension trust tiers and custom agent loop](0242-extension-trust-tiers-and-custom-agent-loop.md)
- [ADR-0239 External agents](0239-external-agent-first-batch-and-managed-installs.md), [ADR-0240 Persistent external ACP sessions](0240-persistent-external-acp-sessions-and-vibe-workers.md)
- [CLI reference](../../docs/cli-reference.md), [Daemon](../../docs/daemon.md), [Plugins](../../docs/plugins.md), [ACP](../../docs/acp.md)
- `packages/coding-agent/src/cli/args.ts`, `main.ts`, `sdk.ts`,
  `extensibility/plugins/loader.ts`, `external-agents/*`,
  `terminal/mygo-trial/native_host.go`, `terminal/mygo-trial/backend.go`,
  `scripts/packaging/*`
