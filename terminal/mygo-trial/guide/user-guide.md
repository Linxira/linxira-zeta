# Zeta Terminal User Guide
A short guide for everyday use. Full documentation: <https://linxira-os.github.io/zh/docs/>.

## Supported platforms
- **Windows 10/11 x64**: WebView2, Nushell or PowerShell 7+ (`pwsh.exe`). Windows PowerShell 5.1 and `cmd.exe` are not supported.
- **Linux x64**: GTK 4 and WebKitGTK 6.0. Nushell is recommended; Bash, Zsh and Fish are also supported.
- **Full packages** include a matching `zetacode` CLI and `zetaide` beside the Terminal host and prefer them. **Pure packages** omit both and use the matching commands from PATH or system packages (Arch/LinxiraOS may use system packages). The MyGo trial shares your `~/.zeta/agent` store with the npm `zetacode` CLI, so providers and sessions stay the same; `-agent-dir` isolates a trial and `-cli` (or `ZETACODE_PATH`) pins the CLI it launches.

## First launch
Start Zeta Terminal. A fresh profile opens a bilingual welcome guide with a language dropdown that switches the whole shell and persists the choice; reopen the guide any time with `F1`. The starter workspace opens with a terminal, the top tab strip and the right-side widget rail; the left rail stays closed until you open it. The window uses Zeta Terminal's own top bar, tabs, workspace menu and minimize/maximize/close controls; there is no native menu bar. An empty workspace shows the start surface: the **Project** banner names the workspace (or the Git root) and its branch and working-tree counts when it is a repository; the tooltip carries the full path.

## Workspaces, tabs, panes and windows
- Click the workspace name in the top bar to open, save, switch or create workspaces. Right-click the workspace name for Open, Save, New, Rename and Delete actions. Multiple workspaces stay saved in the Terminal profile.
- The **+** menu launches profile-bound sessions: **Zeta Work** / **Zeta Personal** run `zeta work` / `zeta personal`, and **Zeta Code Work** / **Zeta Code Personal** run `zetacode work` / `zetacode personal`. The row shows the exact short command; the tooltip carries the canonical `--profile` spelling. A launched tab keeps its Work/Personal badge and the window title names the profile; the agent panel starts in that profile and shows the same command above its composer. The binding is explicit metadata, not inferred from the current directory, and switching an agent panel to another profile starts a fresh session instead of resuming the old one.
- **Layouts** follow `window:layout`: **Tiled** (default) keeps terminal tabs in the top strip and its left rail, when opened, lists workspaces and conversations only. **Sidebar** hides the top strip and moves terminal tabs into the left rail; **Studio** adds a labelled terminal stage beside a wider rail. Closing the rail in Sidebar or Studio returns to Tiled. **Floating** and **Dock** are reserved and open as Tiled.
- Top tabs are pages. Use the tab bar to create, close, rename, reorder and drag tabs; drag a tab past the window edge (or choose **Move tab to new window**) to tear it out into an independent window. In Sidebar and Studio the rail rows are the same tabs and own their close and `+` controls.
- Each tile/pane inside a page owns its own small tab strip and can hold terminal, files, browser, System Info, Resource Manager or other blocks. Split a pane, drag the divider to resize, or magnify the focused pane. Pane tabs can also be torn out into their own window.
- The right widget rail opens the common surfaces: **Terminal**, **Files**, **Web**, **System Info**, **Resource Manager**, **Git** and bottom **Settings**. `Ctrl+N` / `Cmd+N` opens a new block using `app:defaultnewblock`.
- The left rail's **Conversations** section embeds the read-only Resume list when `zetacode serve` is registered on loopback; it never resumes or deletes a session. Conversations no longer use the retired right Agents dock.
- **New Window** from the tray creates another window connected to the same Terminal backend; each window keeps its own active workspace and tab.
- The top bar controls follow the platform: macOS window buttons sit at the left; Windows/Linux controls sit at the right. The action group opens Files, split Down/Right, terminal search, the command palette, Settings and Notification settings. The `+` control follows the last tab and opens the add panel (terminal, files, browser, Notes, Notebook, Kanban, Canvas, Database, System Info, Resource Manager, Git, Help and Tips). Hover a big tab or pane tab to open its resource panel.

## Tray and background behavior

- Zeta Terminal keeps a system-tray icon with its own logo. Click it to show or create a window; right-click for Open, New Window, Settings, Refresh backend, Restart backend, Stop backend, Start at login, Close to tray and Quit. Refresh re-reads the backend view; Restart relaunches the host and embedded `wavesrv`; Stop closes the embedded backend before quitting the host.
- **Close to tray** is on by default: closing the window hides it while terminals and blocks keep running. When a terminal session is still running, closing asks whether to **Hide to tray** or **Keep open** instead of silently hiding it. Disable Close to tray in Settings or the tray menu to make closing the last window quit.
- **Start at login** is off by default. When enabled, a login launch starts hidden in the tray when the tray is available. Each launch refreshes the enabled autostart entry so an app update, package upgrade, or moved AppImage does not leave a stale executable path; a disabled or removed entry is never re-enabled.
- Only one Zeta Terminal host runs per profile. Launching it again focuses or restores an existing window.

## Files, cwd and shells

- Terminal blocks run local PTYs through the shell chosen by Zeta Terminal, or a configured SSH connection (local/SSH status is shown in the terminal strip; switch with `Ctrl+G` / `Cmd+G`). Zeta Terminal does not modify your login shell.
- Nushell, Bash, Zsh, Fish and PowerShell 7+ report their working directory with OSC 7. The Files widget opens a file tree rooted at the current tab's first terminal cwd and follows it as you `cd` in the terminal or change the Zeta Code session cwd. Click a file in the tree to preview or open it.
- Changing the Zeta Code session cwd updates the hosting terminal block's cwd metadata and the Files tree; a live parent shell cannot be externally chdir'd, so the updated cwd applies to the Files tree, new blocks and durable/restarted shells.

## System Info and Resource Manager

- **System Info** shows real host/hardware readings, bounded CPU/memory history graphs, and a collapsible calendar with local date/time; when a live `zetacode serve` is reachable for the project, calendar days mark project events and the card lists upcoming events. The native **Board** and **Calendar** blocks (add-block menu / command palette) read `/api/board` and `/api/calendar` from that server, falling back to a clear offline state. GPU fan and temperature cards stay hidden when the device cannot provide them; right-click the page and choose **Show unavailable GPU sensors** to display them manually. The CPU card reports physical cores and logical threads/SMT when the OS exposes them; the CPU cores card toggles **Cores** and **Threads** so you can inspect aggregate per-core or per-logical-thread utilization. Windows uses PDH/WMI topology, Linux reads sysfs topology and `/proc/stat`; a device without exact SMT mapping shows the per-thread view instead of guessing pairs. Seconds are hidden by default; enable them in the System Info clock control. Unavailable metrics display as unavailable rather than guessed values.
- The primary GPU is the first hardware adapter, with virtual display adapters kept as fallbacks. Utilization comes from OS GPU counters (PDH on Windows, DRM/sysfs or `nvidia-smi` on Linux); total VRAM uses the Windows driver registry size when available and vendor readings where exposed. Fan/temperature inside the GPU need vendor SDKs or `nvidia-smi`; when no reliable reading exists the card says **Unavailable** rather than copying a CPU thermal zone into the GPU slot.
- **Resource Manager** is the task-manager view: PID, PPID, name, CPU%, memory/RSS, threads and state, with sortable columns, name/PID filtering and a full scrollable list. Hold **Ctrl** to freeze the snapshot and current sort order; release to resume. **End** asks for confirmation, tries normal permission first, and on access denial requests explicit elevation (Windows UAC or Linux pkexec/sudo) without storing credentials or running the whole app elevated.
- Tiles and page-like blocks carry a standard top-right close control; terminal, preview, browser and Git chrome use the same icon and tooltip. Window-scoped menu shortcuts use MyGo’s platform symbols (Ctrl on Windows/Linux, Command on macOS), while terminal copy/paste shows the exact per-platform chord. Right-click menus in these pages and the surrounding chrome use the Terminal theme and shortcut labels; empty or irrelevant context menus are suppressed.
- **Tab resources**: rest the pointer on a top tab or pane tab for at least **2 seconds** (`app:tabresourcehoverdelay`, default 2000 ms) to open its terminal process trees: CPU, RSS, process count and every attributed process in a scrollable list (`app:tabresourceprocesslimit`, 0 = all). `app:tabresourcecpualert` and `app:tabresourcememalertmb` highlight usage at or above the configured thresholds (0 disables). The panel is anchored to the tab and uses an opaque theme overlay surface. For a local Linux/Windows terminal, the same panel can set hard **CPU cores** and **memory MB** (0 = unlimited). Limits are per terminal block, persisted with the block and shown only after the backend confirms them. Linux uses a user systemd scope; Windows uses a Job Object; macOS, SSH and WSL are read-only and disable Apply. Applying a new limit to a Linux terminal that has no scope shows **Restart required** and a restart action; the terminal restarts with the saved limit.

## Terminal and coding agent

Run `zetacode` in a terminal block to start the coding agent. The `agent:renderer` setting selects how it renders:

- `tui` (default): the plain terminal UI.
- `tsp`: the native TSP surface inside Zeta Terminal.

With TSP enabled, open a new terminal block after changing the setting. TSP supports transcript, tool cards, pickers, dialogs and composer input; an unresponsive or unsupported guest falls back to terminal output. Plain text and Markdown text surfaces are selectable; right-clicking a selection copies it to the clipboard (clickable tree/picker rows keep their action and do not hijack the click). Zeta Code reports cwd changes back to the terminal so the Files tree follows the active workspace. When a local TSP guest whose `zetaide` resolves sends the `ide.open` host query, the host opens or focuses a native `zetaide` block in a right split of the current tab, keeping the agent terminal in the left pane. Zeta Code routes `/ide`, `/markdown` and pinned answers through that query and stays live; the split's normal divider resizes and persists with the tab layout. The host closes its left rail, Git dock and agent dock for the split without changing terminal tabs; reopen them from their own controls.

## SSH connections

Direct SSH connects a terminal block to an ordinary OpenSSH host and is separate from Zetacode Remote SSH. Open **SSH connections** from the File menu, add panel, or command palette to add, edit, or remove profiles stored through the backend in `connections.json` (name, host, optional user, port, identity key path and display order). The identity field is a path only — Zeta Terminal never reads, copies, or displays key contents; authentication still comes from the OpenSSH key or ssh-agent configuration. Host aliases from your OpenSSH config are listed read-only. `Ctrl+G` / `Cmd+G` lists local, configured profiles and OpenSSH hosts with their status; choosing a host opens or switches a terminal block on that connection.
## Remote SSH

Remote SSH lets a remote `zetacode serve` own the session and execution while Zeta Terminal only displays it. Open **Remote SSH** from the command palette, the window menu, or the add panel: **Add host** records a name, address, user, port, identity key path and remote cwd through the bundled `zetacode remote add`; **Edit** updates an existing entry; **Remove** asks for confirmation before deleting it from `ssh.json`. The key field is a path only — Zeta Terminal never reads, copies or displays key file contents, and authentication still comes from the key or ssh-agent configured for SSH. Choosing a host opens a terminal block running the bundled `zetacode remote attach <host>`, which starts a managed loopback-only SSH tunnel and attaches the full TUI. Sessions, tools and model calls stay on the remote host; closing the local view does not stop the remote session. A paired phone or another browser sees the same inventory read-only at `/remote`, served by `zetacode serve`: name, address, user, ports and remote cwd, never key paths or credentials, and the phone never opens SSH itself. SSH endpoints do not ask for a separate Zeta TOTP.

## Browser and preview blocks
Web blocks use the system WebView (WebView2 on Windows, WebKitGTK on Linux) with native browser chrome and tabs; the right-rail **Web** button opens this surface at `web:defaulturl` (the Zeta repository by default), and new tabs use the same homepage. Address-bar searches use Bing when the UI language is Chinese and Google when it is English; a custom `web:defaultsearch` template takes precedence. Set `web:defaulturl` to `about:blank` if you prefer a blank browser start page. On Windows the agent can automate embedded pages through WebView2 CDP. On Linux, WebKitGTK has no CDP endpoint, so agent browser automation uses the external Chromium/CDP fallback.

Preview blocks render local Markdown, text, unified diffs, CSV/TSV tables, common images, PDFs and HTML in-app. PDF previews use the bundled PDF.js viewer (no network or system browser) and provide page navigation, fit width/page, zoom and text search; missing, corrupt, encrypted or over-128 MiB PDFs show an in-view error, and remote PDFs show the remote hint. HTML previews render in the system WebView as untrusted pages with no Go bridge, permissions, downloads or external navigation, and show an in-view message when the system WebView is unavailable. Other formats open in an external application or `zetaide` when available.
## Notes, Notebook, Kanban, Canvas and Database
The add panel after the tabs opens built-in local documents:

- **Notes**: a Markdown note saved with the block (bounded to 256 KiB), with **Edit** and **Preview** modes; Preview renders headings, lists, inline formatting and code live from the current unsaved text. The status line shows saved / unsaved / saving / failed and offers retry.
- **Notebook**: an ordered Markdown/text cell list saved as versioned JSON with the block; add, delete, move and change cell kinds. It is a notebook editor, not a Jupyter kernel and it does not execute code.
- **Kanban**: columns and cards saved as versioned JSON; add/delete columns and cards, edit text and move cards between columns. Movement is menu-driven.
- **Canvas**: a bounded native sticky-note/shape scene saved with the block; add, delete and edit items, drag or nudge them with the keyboard, and reset.
- **Database**: a read-only SQLite explorer. Choose a regular local `.db`/`.sqlite` file, browse tables/views and run one `SELECT`, read-only `PRAGMA` or `EXPLAIN` at a time. It uses an embedded read-only SQLite engine (no external `sqlite3` needed), with a statement allowlist, a 5-second timeout and bounded rows/output; missing, unreadable or invalid files show an explicit error. Results are never persisted.
- **Knowledge Base**: a read-only view of an external Linxira Knowledge Base (LKB) server. Configure the server with `LKB_URL` (default `http://127.0.0.1:7331`, matching `lkb serve` solo) and an optional Bearer token from `LKB_TOKEN` or `LKB_API_TOKEN`. Browse spaces/pages, read wiki pages, and run Search or Answer with citations, degraded channels, confidence and `knowledge_as_of`; it never sends write/delete/admin requests, keeps no local index and fails closed when LKB is unreachable or unauthorized.

These documents are local to their block: there is no document server, sync, sharing or repository write. Malformed saved metadata opens a safe empty view and keeps the original value until you edit or reset. Screen-cast is not part of this phase.
## Settings and language
Open Settings with the gear button at the bottom of the right widget rail (`Ctrl+,` / `Cmd+,`) or from the tray. The native settings dialog groups options into **Terminal** and **Zeta Code** sections with human-readable labels and descriptions instead of raw setting keys:

- **General**: start at login, close to tray, interface language and window layout (`window:layout`: Tiled, Sidebar or Studio; Floating and Dock are reserved).
- **Appearance / Editor / Terminal**: appearance (`window:theme`: System, Light, Dark), frosted glass (`window:glass`: Off by default, Subtle, Regular), native theme, editor and terminal behavior such as terminal font family, font size (default 12, range 4–64), cursor shape/blinking, scrollback and inline images. Font changes apply live to open native terminals without restarting their shells.
- **Keyboard**: keybindings and input behavior; **Extensions**: Terminal extension policy (`plugins:enabled`, update checks, disabled IDs and permission grants); **TSP**: native surfaces switch (`tsp:native`), wrap, chat style, diff style, work/thinking folding, thought lines and context bar.
- **Agent**: agent renderer (`tui` or `tsp`), ACP agent catalog with explicit Install/Uninstall of managed npm components, quick version management for Zeta Code/Zeta IDE/Zeta Terminal, and related Zeta Code options.
- **Models**: edits the agent files in `ZETA_CODING_AGENT_DIR` or `~/.zeta/agent`: `models.yml` as text and `.env` one row per key. Stored values are masked; **Replace** sets a new one. Untouched lines keep their bytes; **Save files** is atomic per file. `zetacode` and `serve` read the same files.
- **Zeta Code Core** (shown when a loopback `zetacode serve` is reachable): **Server** shows server identity/version/started/host and safe remote-summary fields, and edits `backend.enabled` / `backend.workspace`; **2FA** shows enrollment/policy status and supports explicit enrollment, confirmation, policy changes and confirmation-gated disable; **IM / Channels** shows channel, profile, binding and conversation status and enables/disables instances. Secrets and credentials are never rendered. Complex pairing, remote-token, TLS, QR login, profile and binding editors remain on the existing scoped Settings/Remote/IM pages opened from these sections. Without a running serve the sections show an offline state and never start a server, port, IM channel or 2FA service.
- **Settings**: raw `settings.json` access for advanced keys; only known keys are shown with labels in the regular sections.
`app:language` accepts `en` or `zh-CN`; it applies to the native UI and tray, and is shared with configured agent sessions. `agent:renderer` selects `tui` or `tsp` for new agent panes. The built-in Help guide and welcome tutorial can be switched between English and Simplified Chinese. Glass is off by default; when enabled it applies only to floating chrome (tab pills, menus, popovers, pickers, modals, find bar) and never to terminal content, TSP cards, or the active composer, and it falls back to solid surfaces under reduced transparency, high contrast, forced colors, or low-performance tiers.
## Keyboard shortcuts

| Action | Windows/Linux | macOS |
|---|---|---|
| New tab | `Ctrl+T` | `Cmd+T` |
| New block | `Ctrl+N` | `Cmd+N` |
| New workspace | `Ctrl+Shift+N` | `Cmd+Shift+N` |
| Split right / down | `Ctrl+D` / `Ctrl+Shift+D` | `Cmd+D` / `Cmd+Shift+D` |
| Magnify pane | `Ctrl+M` | `Cmd+M` |
| Close pane / tab | `Ctrl+W` / `Ctrl+Shift+W` | `Cmd+W` / `Cmd+Shift+W` |
| Rename tab | `F2` | `F2` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Cmd+Tab` / `Cmd+Shift+Tab` |
| Jump to tab 1–9 | `Ctrl+1`…`Ctrl+9` | `Cmd+1`…`Cmd+9` |
| Move focus between panes | `Ctrl+Shift+Arrow` or `Ctrl+Shift+H/J/K/L` | same |
| Refocus block | `Ctrl+I` | `Cmd+I` |
| Split before / after | `Ctrl+Shift+S` then arrow keys | same |
| Switch connection | `Ctrl+G` | `Cmd+G` |
| Terminal copy / paste | `Ctrl+Shift+C` / `Ctrl+Shift+V` | `Cmd+C` / `Cmd+V` |
| Clear terminal | `Ctrl+K` | `Cmd+K` |
| Terminal newline | `Shift+Enter` | `Shift+Enter` |
| Pause Resource Manager while held | `Ctrl` | `Ctrl` |
| Open settings | `Ctrl+,` | `Cmd+,` |
| Command palette | `Ctrl+Shift+P` | `Cmd+Shift+P` |
| Search terminal output | `Ctrl+F` | `Cmd+F` |
| User Guide | `F1` | `F1` |
## Troubleshooting and known limits

- **Windows shell prompt**: install Nushell or PowerShell 7+. Windows PowerShell 5.1 and `cmd.exe` are intentionally rejected. **Linux window**: install GTK 4 and WebKitGTK 6.0 runtime packages. Zeta Terminal ships no Chromium.
- **Browser automation**: on Linux use an external Chromium/CDP browser; WebKitGTK automation is not available.
- **Cwd shells**: shells without OSC 7 integration fall back to workspace/block cwd metadata; they do not invent a cwd.
- **Resource limits**: hard CPU/memory caps are available only for local Linux (user systemd) and Windows (Job Object) terminals. macOS, SSH and WSL are read-only: the panel shows the reason and disables Apply. A Linux terminal that was started without a scope must be restarted once after saving a limit; the panel provides the restart action. These caps are operational limits, not a security sandbox.
- **Package updates**: Terminal does not silently self-update. Use **Settings → Version Management** to check releases and explicitly stage/download updates or manage Zeta Code / Zeta IDE versions; finish Terminal updates through the installer or your package manager.
- **Headless or remote sessions**: open files in the connected terminal or IDE; remote preview is not rendered natively.
## Help and feedback
Open the user guide with `F1` (or from the workspace/Help menu). The **About Zeta Terminal** button in the guide shows version, build and platform information. Report Zeta Terminal issues to the Zeta maintainers at <https://github.com/Linxira-OS/linxira-zeta/issues>; do not report Zeta-specific issues to the upstream Wave Terminal project.
