# 0220. Session-scoped MCP preset activation, project opt-in, and `/design stylekit`

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Zeta owner (reported global MCP activation leaking across sessions, missing active-server names, and `/design` exposing only OpenDesign)
- **Links:** [ADR-0172](0172-builtin-mcp-presets-on-demand-exposure.md), [MCP configuration](../../docs/mcp-config.md), [Design bridge](../../docs/design.md), [mcp_manage](../../docs/tools/mcp_manage.md), [MCP manager](../../packages/coding-agent/src/mcp/manager.ts), [sidebar](../../packages/coding-agent/src/modes/components/sidebar.ts), [design command](../../packages/coding-agent/src/design/command.ts)

## Context

Built-in MCP presets (StyleKit and Sculta) were enabled only through a
user/global setting (`mcp.presets.<id>`), so a preset enabled in one live
session became active in every session sharing that settings root. The
right-side MCP panel showed only anonymous connected/pending/failed counts, not
which servers were active. `/design` exposed only the workspace OpenDesign
bridge (`status|enable|disable`), so StyleKit had no slash path even though it
is a built-in MCP preset. A user choosing the approval dialog's "Always for
this session" for an agent tool call was surprised that the subsequent
`mcp_manage` preset activation persisted globally: that approval grants the
tool call, not the MCP activation scope.

## Decision

1. **Three scopes for built-in MCP presets.** `McpPresetScope` is
   `"session" | "user" | "project"`:
   - `"session"` uses a runtime settings override (`handle.override`) on the
     live session's settings. It never writes config and is invisible to other
     sessions/processes. In a live session, `mcp_manage` preset
     `install`/`enable`/`disable`/`remove`, TUI `/mcp preset
     install|uninstall`, TUI `/mcp enable|disable` for virtual presets, and
     `/design stylekit` default to this scope. CLI and ACP hosts without a live
     Zeta-hosted MCP session keep the persisted `"user"` default.
   - `"user"` is the explicit persisted global setting (`handle.set`/`unset`).
   - `"project"` explicitly writes the preset's server definition into the
     project `.zeta/mcp.json` (requires `mcp.enableProjectConfig`) and removes
     it from there; project settings provenance still cannot auto-enable a
     preset. This is the explicit repository-scoped opt-in.
   - Custom MCP servers keep their existing `user`/`project` config behavior;
     passing `scope: "session"` for a custom server is refused with guidance.
2. **Approval vs activation is explicit.** The approval dialog's "Always for
   this session" covers the `mcp_manage` tool call only. Tool prompt/docs state
   that activation scope is controlled by the `scope` argument, and session
   activation is the default for live agent/TUI changes.
3. **StyleKit slash adaptation.** `/design stylekit [status|enable|disable]
   [--scope session|user|project]` toggles the existing StyleKit MCP preset
   (`mcp.presets.stylekit`) without conflating it with OpenDesign. `/design
   enable` still enables only `.zeta/design.yml`/the `design` tool and never
   implicitly enables StyleKit; the two surfaces remain separate.
4. **Visible active MCP names.** The sidebar MCP panel renders one row per
   active server (`✓ stylekit`, `◌ pending`, `✗ failed`) from the existing
   session connection-status sets, in addition to the health counts. It adds no
   second manager or server state.
5. **Coverage.** Tests cover session-override isolation and no config write,
   project-scope write/removal, `/design stylekit` session toggling, and
   sidebar server-name rows; docs, prompts, CHANGELOG, and UPDATE-LOG are
   updated.

## Consequences

- Enabling StyleKit in one session no longer activates it in another; a user
  can still explicitly choose `--scope user` (persist globally) or `--scope
  project` (persist in the repository).
- Session-scoped presets disappear with the live session; a new session starts
  from the persisted/default state.
- `/design stylekit` gives the HTML-style StyleKit preset a discoverable slash
  path while OpenDesign remains a separate workspace bridge.
- Existing CLI/ACP preset flows that persist for Zeta-hosted sessions remain
  compatible because their hosts do not opt into session-scoped overrides.

## Alternatives

- **Keep presets user/global only and document it:** rejected; the owner
  reported cross-session leakage and explicitly expects session/repository
  activation.
- **Persist session activation in a new state file:** rejected; runtime
  overrides already exist on the session settings instance and need no new
  storage or cleanup.
- **Make `/design enable` enable StyleKit too:** rejected; it would implicitly
  start a hosted network MCP server and merge two intentionally separate
  surfaces.
- **Replace the MCP sidebar counts with a static list:** rejected; the panel
  keeps health counts and adds names from the same session status source.

## Links

- [ADR-0172](0172-builtin-mcp-presets-on-demand-exposure.md)
- [MCP configuration](../../docs/mcp-config.md)
- [Design bridge](../../docs/design.md)
- [mcp_manage](../../docs/tools/mcp_manage.md)
- [MCP presets source](../../packages/coding-agent/src/mcp/presets.ts)
- [MCP management](../../packages/coding-agent/src/mcp/management.ts)
- [MCP presets tests](../../packages/coding-agent/test/mcp-presets.test.ts)
- [Design bridge tests](../../packages/coding-agent/test/design-bridge-agent.test.ts)
- [Sidebar MCP test](../../packages/coding-agent/test/ui/sidebar/mcp.test.ts)
