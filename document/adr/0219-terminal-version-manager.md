# 0219. Zeta Terminal tool version management and explicit update checks

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Zeta owner (2026-12-27 direction: a quick entry in Zeta Terminal's Settings page that exposes version management for Zeta Code, Zeta IDE and Zeta Terminal itself, including explicit update checks).
- **Links:** [ADR-0215](0215-terminal-acp-catalog-and-thin-fetch.md), [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [Terminal catalog](../../terminal/pkg/acp/catalog.go), [thin fetch](../../terminal/pkg/acp/toolfetch.go), [Terminal native settings](../../terminal/mygo-trial/native/shell/settings_integration.go)

## Context

ADR-0215 made Terminal a thin host whose `zetacode` and `zetaide` companions are resolved or fetched explicitly, while the host still had no user-facing surface for selecting versions or checking for releases. `FetchTool` existed as an atomic library but had no RPC/UI caller, managed tools were not consulted by the ACP command resolver, and the native Settings page had no Agents or version-management page. The owner also wants Terminal's own release status visible next to Zeta Code and Zeta IDE so users can check for updates without hunting through release pages or package-manager commands.

## Decision

1. **One quick Settings entry.** The native MyGo Settings page gets a visible quick button for **Version Management**. It opens a dedicated page with one row for Zeta Code, Zeta IDE and Zeta Terminal. The page is local and read-mostly until the user clicks an explicit action.
2. **Throwaway version store.** Managed companion binaries live under the existing `ManagedToolsRoot()` tree (`<config>/tools/<tool>/<version>/`). Active-version selection is an atomic marker/metadata record validated against an existing executable; version strings and paths are validated so no traversal is possible. Removing an install never removes an unrelated user/global binary.
3. **Explicit install and activation.** Install uses the existing atomic `FetchTool` pipeline (staging, source validation, optional checksum, executable `--version` verification, atomic replacement and rollback). Package runners (`npx`, `pnpx`, `bunx`, `yarn`, `pnpm`) remain refused; nothing is downloaded on page load, on panel open, or by detection. Activation only switches to an already verified installed version.
4. **Resolution precedence.** Explicit `ZETACODE_PATH`/catalog path overrides still win, followed by a valid managed active version, then bundled/PATH fallbacks. The resolved managed tool is a native executable and is used by the host/ACP launch paths without forwarding ambient `os.Environ()`.
5. **Read-only update checks.** "Check updates" queries npm/GitHub release metadata through an injectable HTTP client with bounded timeouts. It is a separate explicit action from installation and tolerates offline/rate-limited failures with a clear inline error. Tests use fake servers and never require network.
6. **Terminal itself.** The Terminal row reports the running host/backend version, checks the latest published Terminal release, and shows update availability. It may stage or open a verified release asset when the user explicitly requests it, but it must not overwrite a running executable or claim an update was installed without verification; any required restart/installer step is stated explicitly.
7. **Native Agents settings.** The same native Settings area exposes the ACP catalog with explicit Install/Uninstall buttons backed by the existing managed-component API. No ACP component is prebundled; every install/uninstall requires confirmation and preserves rollback-safe semantics.
8. **Tests.** Backend tests cover version parsing, active-version resolution, update checks, install/activation rollback and no-traversal validation; native UI tests cover the quick entry, three version rows, check/install/activate/error states, and the Agents catalog install/uninstall confirmation flow using fake RPCs.

## Consequences

- Users can see and control companion tool versions from Terminal without a second package manager surface or global npm mutation.
- Thin Terminal remains host-only: the packaged app is still one host binary plus runtime payload; companion versions are per-user state.
- Update checks remain safe when offline; failures never create half-installed trees or imply success.
- Advisory previous limits: zetcode/zetaide binaries fetched by earlier builds remain untouched and discoverable as installed versions; the resolver prefers the active managed version when present.
- Terminal self-update remains deliberately conservative on Windows/Linux (no silent in-place replacement of the running host).

## Alternatives

- **Auto-update on launch:** rejected; violates explicit consent, makes startup network-dependent and can mutate binaries without user action.
- **Bundle all companions with a version picker:** rejected by ADR-0186 amendment / ADR-0215 thin-host direction.
- **Use global npm versions as the source of truth:** rejected; global installs are user-owned and not rollback-safe for Terminal.
- **Overwrite the running Terminal binary directly:** rejected; unreliable and unsafe on Windows; an explicit installer/restart step is required.

## Links

- [ADR-0215](0215-terminal-acp-catalog-and-thin-fetch.md)
- [Zeta Terminal ACP docs](../../docs/acp.md)
- [Thin tool fetch](../../terminal/pkg/acp/toolfetch.go)
- [Native settings](../../terminal/mygo-trial/native/shell/settings_integration.go)
