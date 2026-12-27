# 0215. Zeta Terminal ACP catalog, secret references, per-panel agents, and thin self-fetch

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Zeta owner (2026-12-27 1.5.44 direction: Terminal agents.json catalog, negotiated auth, secretstore env refs, per-panel agent selection, managed npm ACP components, thin Terminal host that fetches zetcode/zetaide explicitly).
- **Links:** [ADR-0126](0126-acp-is-a-host-client.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [external agents](../acp-external-agents.md), [Terminal catalog](../../terminal/pkg/acp/catalog.go), [Terminal docs](../acp-external-agents.md)

## Context

Terminal's ACP client resolved one hardcoded `zetacode acp` command, declared empty `clientCapabilities` (correct, ADR-0126), called `client.Authenticate(ctx, "agent")` unconditionally, passed `os.Environ()` to the child, and owned a single process-wide panel. External agents advertise their own auth methods (or none), and the owner requires no vendoring, no implicit `npx`, explicit installation/consent, private env references through the encrypted `secretstore`, and a thin Terminal host that fetches `zetacode`/`zetaide` itself from GitHub Release or npm.

## Decision

1. **Catalog.** `acp.LoadAgentCatalog()` reads `agents.json` (Wave config dir, or `ZETACODE_AGENTS_JSON`), merges entries over `DefaultAgentCatalog` by id, validates platform/command, and refuses package runners (`npx`, `pnpx`, `bunx`, `yarn`, `pnpm`) as an ACP command. Catalog entries carry id/name/tier, explicit `acpCommand`, auth methods/preferences, model list, platforms, managed npm package/version, binary/path override env, and secretstore env references. ORCA/CC Switch are host managers and are excluded.
2. **Auth negotiation.** `SelectAuthMethod`/`AuthenticateAdvertised` choose a method only from `initialize.authMethods`: requested method (if advertised), then entry default/preferences, then first advertised; an empty advertised list skips `authenticate` entirely. No hardcoded `"agent"` remains in Terminal. `clientCapabilities` stays empty `{}`.
3. **Private env only.** `BuildPrivateAgentEnv` returns only catalog `envRefs` resolved from the existing encrypted `secretstore` (plus explicit extra block env and fixed Windows `SystemRoot`/`WINDIR` when present). `os.Environ()` is never forwarded to the ACP child. Missing required secrets fail launch with a clear message; optional secrets are omitted.
4. **Per-panel selection.** `panelRegistry` keys `panelSession` by `panelId`, each with its own event scope `agent:panel:<id>`, generation, status/config/permissions/replay, and selected catalog agent. New `Panel*For`/`PanelStartAgent` RPCs drive named panels; legacy `Panel*` RPCs keep targeting the default panel for compatibility. `AgentController` also reads `agent:id` metadata and resolves catalog entries.
5. **Explicit managed npm components.** `PanelInstallAgentComponent(ctx, agentId, confirm)` requires explicit confirmation, validates package/version/platform, installs `package@version` with npm into a staging directory under the managed `acp-agents/<id>` tree, verifies the expected binary, then atomically renames; any failure removes staging and restores the previous install. Uninstall does the same with explicit confirmation and rollback. Nothing is preinstalled; global npm/user installs are untouched.
6. **Thin Terminal self-fetch.** `https://github.com/Linxira/linxira-zeta/releases` / npm are the only fetch sources for `zetacode`/`zetaide`; `FetchTool` validates tool/version/source/platform, stages downloads in a sibling temp dir, checks optional SHA-256, verifies the binary version, and atomically activates it, preserving the previous binary and removing staging on any failure. Terminal's main binary ships only the host; suite packaging is not a prerequisite.
7. **Docs/tests.** `docs/acp.md` and `document/acp-external-agents.md` describe the catalog/auth/env/performance contract; tests cover catalog validation, auth negotiation, private env isolation, atomic tool fetch/rollback, and managed component install rollback.

## Consequences

- Detection/catalog lists agents without spawning or installing them; launch remains explicit and user-controlled.
- Third-party agents with no auth methods work without a failing `authenticate` call; Zeta's own `agent` method is still selected when advertised.
- No ambient process environment crosses into an ACP child, closing credential/environment leakage.
- Multiple panels can run different agents concurrently with isolated events and state.
- A failed explicit fetch/install leaves no partial tree and keeps a previous working installation.

## Non-goals

- No vendored third-party agent binaries or CLIs.
- No automatic `npx`/download on panel open; install/fetch is an explicit user action.
- No fs/terminal client capabilities added to ACP (ADR-0126 boundary unchanged).

## Alternatives

- **Keep one hardcoded `zetacode` command and singleton panel.** Rejected: cannot satisfy multi-agent selection or per-panel isolation.
- **Continue passing `os.Environ()`.** Rejected: leaks unrelated/provider secrets and violates the private-env contract.
- **Install components globally with npm `-g`.** Rejected: mutates the user's global toolchain and is hard to roll back; managed per-agent staging is reversible.
- **Bundle zetcode in Terminal.** Rejected by the owner's thin-Terminal direction; explicit self-fetch keeps releases decoupled and auditable.

## Links

- [ADR-0126](0126-acp-is-a-host-client.md)
- [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md)
- [external agents](../acp-external-agents.md)
- [Terminal catalog](../../terminal/pkg/acp/catalog.go)
- [tests](../../terminal/pkg/acp/catalog_test.go)
