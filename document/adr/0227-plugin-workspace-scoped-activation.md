# 0227. Workspace-scoped plugin activation via manifest workspace paths

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (2026-12-28 Linxira/Terminal batch plan: system plugin only in the two Linxira workspaces)
- **Links:** [0178](0178-session-scoped-plugins-and-managed-plugin-page.md), [0206](0206-external-source-ingress-via-plugin-adapters.md), [plugins docs](../../docs/plugins.md), [writing a plugin](../../docs/writing-a-plugin.md), [roadmap](../roadmap.md)

## Context

Zeta plugins are installed at user, project, or session scope
(ADR-0178). A user-scoped plugin is discovered for every session cwd, so a
Linxira system plugin installed once for Terminal first-run provisioning would
otherwise contribute its skills/pages/tools in unrelated projects. The
Linxira integration needs the plugin active only while the session workspace is
`~/Linxira/system` or `~/Linxira/debug`, without adding a second install root,
a second registry, or a fake runtime allowlist.

## Decision

1. **Optional manifest field `zeta.workspacePaths`.** A plugin manifest may
   declare `workspacePaths: string[]` (also readable under the existing `pi`
   manifest key via `readPluginManifest`). Entries are absolute paths or
   `~`-prefixed home-relative paths; relative entries are rejected and ignored
   with a warning. When the field is absent or empty the plugin keeps today's
   global behavior.
2. **Eligibility is computed per session cwd.** A plugin with non-empty
   `workspacePaths` is eligible only when the resolved session cwd is equal to
   or inside one of the resolved allowed directories (path-segment boundary,
   not a string-prefix match; symlink resolution is not required for this
   non-security convenience gate). The resolved OS home expands `~`.
3. **Effective enablement is the existing configured enablement AND workspace
   eligibility.** User/project/session enablement and `pluginScope` overrides
   cannot bypass the workspace gate. Ineligible plugins are omitted from
   `getEnabledPlugins` and appear disabled in the inventory for that cwd;
   persisted user/project state is not rewritten. Project-scope shadowing keeps
   its existing precedence when the project copy is eligible.
4. **Linxira integration uses the field, not hard-coded paths in core.** The
   `linxira-system` plugin manifest declares
   `workspacePaths: ["~/Linxira/system", "~/Linxira/debug"]`; Zeta core only
   implements the generic manifest gate and tests. This is a load-scope gate,
   not a security boundary or sandbox.

## Consequences

- One user-scoped install can serve both Linxira workspaces while remaining
  inactive in ordinary projects; no extra plugin root/registry is created.
- Plugin list/UI effective state is cwd-dependent for workspace-restricted
  plugins; docs and tests must state that persisted enablement is not changed.
- Malformed/relative `workspacePaths` entries are ignored with a warning so a
  bad manifest cannot silently activate the plugin everywhere.

## Alternatives

- **Hard-code `~/Linxira/system` and `~/Linxira/debug` in the plugin loader** —
  rejected: couples core to one product integration and cannot be tested or
  reused cleanly.
- **Install the plugin only as a project-scope plugin in each workspace** —
  rejected: requires two installs, misses workspace creation order, and does
  not express one user-scoped plugin's intended two-workspace scope.
- **Add a new plugin scope/registry** — rejected: violates the four-data-store
  boundary and duplicates existing user/project/session scope logic.

## Links

- [ADR-0178](0178-session-scoped-plugins-and-managed-plugin-page.md), [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md)
- [Plugins docs](../../docs/plugins.md), [Writing a plugin](../../docs/writing-a-plugin.md)
