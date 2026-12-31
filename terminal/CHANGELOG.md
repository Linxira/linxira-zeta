## [Unreleased]

### Added

- Split IDE layout: `host-ide` is advertised only for local terminal guests with a resolvable `zetaide`; `ide.open` opens or focuses zetaide in the right pane of the agent's tab, closes the native left rail/Git dock/agent dock for the split, and keeps the existing draggable divider with layout persistence.
- Profile-bound launch: the + menu starts `zeta work`/`zeta personal` and `zetacode work`/`zetacode personal` in a tab that keeps a Work/Personal badge, title suffix, agent-panel profile, and the canonical `--profile` command in its tooltip; a profile change starts a fresh session instead of resuming across profiles.
- Autostart reliability: an enabled login entry is refreshed on each launch so app updates, package upgrades, and moved AppImages do not leave a stale executable path; disabled entries stay disabled.
- Faster serve attach: loopback `serve` registrations are probed concurrently and discovery warms when the native window attaches.

## [1.5.45] - 2026-12-28

### Added

- Thin host-only Zeta Terminal package (ADR-0186 amendment/ADR-0215): MyGo host plus target-platform `dist/` runtime payload; `zetacode`, `zetaide`, and ACP agent components are fetched explicitly on demand rather than bundled.
- ACP agent catalog and per-panel selection (ADR-0215/ADR-0219): negotiated `initialize.authMethods`, encrypted `secretstore` env references with no ambient `os.Environ()`, explicit managed npm component install/uninstall with rollback, and per-panel native/React ACP panels.
- Terminal version manager and explicit update checks (ADR-0219): Settings → Agents and the Terminal version page inspect/activate managed `zetacode`/`zetaide` and ACP components; no silent overwrite of the running host.
- Native document basics (ADR-0223/ADR-0224): embedded PDF.js viewer, read-only embedded SQLite Database view, direct SSH profiles over the existing Wave backend, read-only external LKB Knowledge Base view, Notes live Markdown preview, and native HTML preview in the system WebView.
- Linxira OS bootstrap and autostart: Linux Linxira OS detection, read-only `linxira-config` npm mirror discovery, user-level first-run provisioning with explicit confirmation/progress/rollback, and one-time user-level autostart with an explicit opt-out.
- Native TSP/terminal interaction fixes: TSP welcome/composer dock centering, resizable/state-safe Git dock, two-axis diff scrolling, narrow-pane readability, native Tern design tokens, TSP copy actions for Markdown/Mermaid/SVG, and Nushell OSC 133 scroll fix.

### Changed

- Default official marketplace and managed tool resolution align with the current Zeta runtime; Terminal no longer ships a full-family bundle.

## [1.5.27] - 2026-12-17

- Previous published Terminal release.
