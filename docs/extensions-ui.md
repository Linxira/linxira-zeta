# Extension UI Integration

Back to [extensions](./extensions.md).

## UI integration points

`ctx.ui` implements the `ExtensionUIContext` interface. Support differs by mode.

### Interactive mode (`extension-ui-controller.ts`)

Supported:

- dialogs: `select`, `confirm`, `input` (honors `ExtensionUIDialogOptions.secret` by masking typed characters as bullets), `editor`, optional `askDialog`
- input editing: `setEditorText`, `getEditorText`, `pasteToEditor`, `editor`; `supportsEditor` indicates whether paste updates a local or remote composer (absent means unsupported)
- autocomplete stacking: `addAutocompleteProvider(factory)` wraps the built-in editor provider (factories apply in registration order and re-apply on every slash-command refresh)
- terminal title and working message (`setTitle`, `setWorkingMessage`)
- notifications/status/editor text/terminal input/custom overlays
- theme listing/loading by name (`setTheme` supports string names)
- tools expanded toggle
- `rerenderMessage(timestamp)`: draws the assistant reply with that `message.timestamp` again, re-running the [assistant text renderers](#assistant-text-renderer); a no-op while `extensionRenderers.assistantText` is off
- `refreshTranscript(ids)`: asks the [transcript presenters](#transcript-presenter) again for the blocks with those ids and redraws the ones whose display changed
- `getLinkClicksAvailable()`: whether picking a [claimed link](#extension-link-schemes), by its hint tag or a click, raises `link_activate` right now

Current no-op methods in this controller:

- `setFooter`
- `setHeader`

`ctx.ui.composer` holds the [composer hooks](#composer-hooks): key handlers,
decorations, a submit transform and the shape. They replace the removed
`setEditorComponent`/`getEditorComponent`.
`setWidget` shows a widget above or below the editor (`placement: "aboveEditor" |
"belowEditor"`): string arrays show up to 10 content lines plus a truncation notice;
a factory `(ui, theme) => …` returns pi-tui nodes or a rows object. Pass `undefined`
to remove a widget; setting a key again replaces it in place.
`custom(factory, options)` shows the factory's view with keyboard focus until it
calls `done`: one root node (it takes focus, so handle keys with its `onKey`) or a
rows object (keys and pastes arrive at its `handleInput` as raw input).
`{ overlay: true }` draws it over the transcript, `fullscreen: true` on the
alternate screen; `onHandle` receives `{ closed, close(), isFocused() }`
(`isFocused()` is true while keyboard focus is on the overlay or a node inside it). The factory's `ui`
argument offers `requestRender()` (repaint rows objects), `size()` and
`suspend(run)` (hand the terminal to an external editor while `run` settles).

#### Launching terminal commands

`ctx.ui.openTerminal(request)` is available only in the interactive TUI. It creates a
multiplexer pane or provider-native group (a tmux window, Zellij/Herdr/Orca tab, or CMUX
workspace—not an OS window) and returns the reported native ID, plus a `warning` when
the provider started the command but could not show it where requested. RPC, ACP,
print, and headless contexts do not provide this optional method. The request type and
supported provider set derive from canonical launch capabilities: tmux, Zellij,
Herdr, CMUX, and Orca are supported; screen and wmux remain recognized by the
multiplexer taxonomy but are currently unsupported.

Provider-specific session detection is centralized in the pi-tui terminal driver,
`@linxiraos/pi-tui/driver/mux/detect` (`MultiplexerId` names every recognized
multiplexer). `hasMultiplexerSession(provider, env)` checks explicit session markers,
while `classifyMultiplexer(env)` names the multiplexer hosting the process: session
markers first, then a `tmux`/`screen` `TERM` fallback, then outer applications such as
Orca, so a multiplexer running inside Orca wins. `insideMultiplexer(env)` is true only
when the classified multiplexer owns the screen grid; Orca keeps the direct-terminal
render path. A classified multiplexer does not prove that a nested provider session or
a native pane ID exists. Every function takes the environment explicitly (pass
`Bun.env` for the current process).

The TUI host injects this capability; extensions do not need to import dispatcher
code to use it.

Built-in OMP callers can pass `classifyMultiplexer(env)` to
`getTerminalLaunchPlacement(...)` for support and presentation metadata or as the
first argument to `createDefaultTerminalLaunchRequest(...)` for a validated
provider-default request. The factory also takes a placement, command argv, cwd, and
optional shell confirmation. Both helpers are exported by
`src/subprocess/terminal-launch.ts`.
Placement lookup returns the provider display name, user-facing group label (such as
`pane`, `tab`, or `workspace`), and any required shell grammar, or an error when no
multiplexer is detected or the provider does not support that placement. The request
factory returns `{ request }` or `{ error }`, validates the constructed request, and
leaves provider-specific target, focus, direction, and execution options unset so the
backend applies its own defaults. For shell-input launches, pass `shellGrammar: "posix"`
only after confirming the destination shell uses POSIX grammar; the factory rejects
a missing assertion. Extensions can continue using `ctx.ui.openTerminal(...)` with
explicit typed requests.

```ts
const result = await ctx.ui.openTerminal?.({
	multiplexer: "tmux",
	placement: "pane",
	command: ["bun", "run", "dev"],
	cwd: ctx.cwd,
	target: process.env.TMUX_PANE!,
	focus: false,
	execution: "direct",
});
```

Targets are provider-native IDs/refs, with different meanings by placement:

- tmux pane placement targets a pane ID and defaults to `TMUX_PANE`; new-window
  targets are session names/IDs and may be omitted inside the current TMUX session.
  An explicit pane or session target can address the CLI when `TMUX` is unset.
- Zellij pane placement may target an existing tab ID (Zellij 0.44.1 or newer).
  New-tab creation has no target option. Both require an active `ZELLIJ` session.
- Herdr pane placement targets a pane ID and defaults to `HERDR_PANE_ID`; tab
  placement targets a workspace ID and defaults to `HERDR_WORKSPACE_ID`. The
  destination must be in an active Herdr pane or workspace.
- Orca pane splits resolve `ORCA_PANE_KEY` to the current terminal handle;
  detection requires both `ORCA_PANE_KEY` and `ORCA_WORKTREE_ID`. Tab creation
  defaults to worktree `id:<ORCA_WORKTREE_ID>`; an application label alone is
  insufficient to detect an Orca session. Targets, titles, and commands are passed
  as `--flag=value`, so a value starting with `--` stays data.
- CMUX pane placement targets a surface ID; workspace placement targets a window
  ID. Both targets may be omitted when the corresponding CMUX context is active.
  An explicit surface target is authoritative and is not combined with the ambient
  workspace. Socket-path and transport markers alone do not establish an active
  local CMUX surface.

Unsupported target combinations fail rather than being ignored. Capability checks
use provider identity markers or a native target, not `TERM` alone. `focus` controls
apply only where a placement supports them: tmux uses `-d` when false, Zellij uses
`--no-focus` (Zellij 0.45.0 or newer), Herdr uses `--focus`/`--no-focus`, and CMUX
passes `--focus true|false` to both split and workspace creation. Orca tab creation
maps `focus: true` to `--focus`; otherwise focus follows Orca's default. Orca pane
splits have no focus option. When Orca cannot show a new tab, it starts the command
in a background terminal, and the result's `warning` says so.

Execution is provider-specific. tmux execs a multi-argument command directly but runs
a single argument through its configured `default-shell -c`, which may be fish, Nushell,
or another non-POSIX shell. For one-argument direct launches the dispatcher prefixes
`/usr/bin/env --`, keeping executables with spaces, leading dashes, or shell
metacharacters as data; a one-argument executable name containing `=` is rejected
because `env` reads it as an assignment. `execution: "shell"` POSIX-quotes the argv
and runs it with `/bin/sh -c`, independent of `default-shell`. tmux format-expands its
start directory, so the dispatcher passes every `#` in `cwd` as `##`. Zellij accepts
direct argv execution. Zellij options that need a newer CLI than the one installed
(tab placement before 0.44.0, `target` before 0.44.1, `focus: false` before 0.45.0) fail before anything is created,
with an error naming the required version; the dispatcher checks `zellij --version`
once per process.

Herdr `pane run` types text into the destination's interactive shell, so the
adapter writes the POSIX-quoted argv to a private, self-deleting `/bin/sh` script
under the temp directory and types only its absolute path. Any interactive shell
that runs a bare path (POSIX shells, fish, Nushell) launches the exact argv, so
Herdr requests take no `shellGrammar`. Herdr launches are rejected on Windows.

CMUX `--command` and Orca `terminal split`/`terminal create`
submit shell command text to the destination's interactive shell rather than
launching argv directly. Their requests therefore require `shellGrammar: "posix"`.
Set it only after confirming that the destination shell accepts POSIX syntax; it
is not inferred from the local OS or `$SHELL`, and the configured shell is not
guessed. Without that assertion, do not request a CMUX or Orca launch.
Once asserted, argv words are quoted with the shared POSIX shell-quoting helpers.
Orca split/create have no `--cwd` flag, so the adapter prepends
`cd <quoted-cwd> &&` before the quoted command in `--command`; CMUX split also
changes directory inside its shell before entering the command. These quotes are
not claimed to work in Nushell, PowerShell, `cmd.exe`, or other shell grammars.
The Orca CLI is resolved in Orca's documented order: `ORCA_CLI_COMMAND` when set,
`orca-dev` in an Orca development checkout (`ORCA_DEV_REPO_ROOT`), `orca-ide` on Linux
outside an Orca terminal, and `orca` otherwise.

Because these commands are submitted as terminal input, shell-input requests
reject C0/C1 control bytes and DEL in command arguments before creating a pane or
workspace; CMUX and Orca also reject them in `cwd`, which is embedded in their
shell command. The restriction is not applied to direct tmux or Zellij argv,
where argument newlines remain data rather than terminal input.

Herdr, Zellij, and Orca `window` placements create tabs; CMUX creates a workspace.
Provider-specific fields include pane direction, Zellij floating panes/names,
Herdr tab labels, and CMUX workspace names. Zellij floating panes cannot specify a
split direction, and Zellij new-tab creation cannot target a tab. tmux returns
required pane (`%...`) or window (`@...`) IDs; Zellij 0.44.0 and newer report the pane ID
as `terminal_<id>` and tab IDs as numeric strings, while older Zellij pane launches report
none, so `result.id` is unavailable; Herdr requires pane/tab IDs in
its JSON response. CMUX reports workspace/pane IDs when present, but its JSON
response may omit an ID, in which case `result.id` is unavailable.
Orca returns a pane handle at `result.split.handle` or a tab handle at
`result.terminal.handle`; the top-level JSON `id` is the RPC request ID, not the
terminal handle.

`cwd` must be an absolute path. A request that is not an object or names an unknown
multiplexer or placement rejects with a `TypeError`. Every other failure, including a
recognized provider or placement without launch support, rejects with a sanitized
`TerminalLaunchError` naming the provider, operation, and exit status when available;
command argv and CLI output are not included. CMUX and Orca reject malformed JSON
responses without retrying creation.

There is no shared environment override: each multiplexer applies its own
environment propagation rules; the dispatcher does not synthesize uniform variable
inheritance. Request argv stays separate for direct backends; only shell-input
backends turn argv into shell text, under the required POSIX grammar assertion.

### RPC mode (`rpc-mode.ts`)

`ctx.ui` is backed by RPC `extension_ui_request` events:

- dialog methods (`select`, `confirm`, `input`, `editor`) round-trip to client responses; `input` forwards `ExtensionUIDialogOptions.secret` as an unnegotiated host hint (`secret?: boolean`) on the `extension_ui_request` frame
- fire-and-forget methods emit requests (`notify`, `setStatus`, `setWidget` for string arrays or removal, and `setEditorText` as `method: "set_editor_text"`); `pasteToEditor` falls back to `setEditorText`
- `setTitle` emits only when `PI_RPC_EMIT_TITLE` is `1`, `true`, `yes`, or `on` (case-insensitive)

Unsupported/no-op in RPC implementation:

- `onTerminalInput`
- `custom`; optional `askDialog` is absent
- `getEditorText` returns `""`; `composer` is absent
- `setFooter`, `setHeader`, `addAutocompleteProvider`
- `setWorkingMessage`
- theme switching/loading (`setTheme` returns failure)
- tool expansion controls are inert

### Print/headless/subagent paths

When no UI context is supplied to runner init, `ctx.hasUI` is `false` and methods are no-op/default-returning. Both `--mode rpc --no-ui` and `--mode rpc-ui --no-ui` take this path for extensions; `rpc-ui` tool dialogs remain enabled.

### ACP mode

ACP installs an elicitation-bridged UI context (`createAcpExtensionUiContext` in
`modes/acp/acp-agent.ts`). `ctx.mode` is `"rpc"` and `ctx.hasUI` is `true`.
`select`/`confirm`/`input`/`editor` and optional `askDialog` round-trip as ACP form
elicitations; defaults are returned when the client lacks `elicitation.form`, and `input` returns `undefined` without emitting a form elicitation when `dialogOptions.secret` is `true`.
The non-elicitation surface (widgets, editor control, theming, terminal input,
autocomplete stacking) is inert; `notify` logs a debug notification.

## Session and state patterns

For durable extension state:

1. Persist with `pi.appendEntry("com.example.my-extension.state", data)`. The `customType` namespace is global: use a package- or reverse-domain-qualified value and avoid the core-reserved values in the [`custom` session-entry reference](./session.md#custom).
2. Rebuild state from `ctx.sessionManager.getBranch()` on `session_start`, `session_branch`, `session_tree`.
3. Keep tool result `details` structured when state should be visible/reconstructible from tool result history.

Example reconstruction pattern:

```ts
pi.on("session_start", async (_event, ctx) => {
	let latest;
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type === "custom" && entry.customType === "com.example.my-extension.state") {
			latest = entry.data;
		}
	}
	// restore from latest
});
```

### Session-entry roles (`message.role` is camelCase)

When you iterate `ctx.sessionManager.getBranch()`, each persisted entry has a `type`
(`message`, `custom_message`, `branch_summary`, `compaction`, …; the
[session-entry model](./session.md#entry-taxonomy) is the reference). A `type: "message"`
entry carries an `AgentMessage` under `entry.message`, whose `role` discriminant is
**camelCase** — not the snake_case used by the raw LLM wire format or by the
`tool_call` / `tool_result` **hook** names above:

| Persisted `entry.message.role` | Meaning                                                                    |
| ------------------------------ | -------------------------------------------------------------------------- |
| `user`                         | User / tool-feedback turn.                                                 |
| `developer`                    | Developer-role instruction turn.                                           |
| `assistant`                    | Model turn. Tool calls are `{ type: "toolCall" }` blocks inside `content`. |
| `toolResult`                   | One tool's result — **not** `tool_result`. Has `toolCallId` / `toolName`.  |
| `bashExecution`                | Standalone `!`-bash run.                                                   |
| `pythonExecution`              | Standalone python run.                                                     |
| `hookMessage`                  | Legacy hook-injected message (migration only; use `custom`).               |
| `fileMention`                  | Inlined `@file` mention contents.                                          |

Three roles in reconstructed agent context come from dedicated source entries in
extension-facing branch history; `getBranch()` exposes those source entries instead:

| Persisted `entry.type` | Reconstructed `message.role` | Meaning                               |
| ---------------------- | ---------------------------- | ------------------------------------- |
| `branch_summary`       | `branchSummary`              | Summary of an abandoned branch.       |
| `compaction`           | `compactionSummary`          | Compaction summary turn.              |
| `custom_message`       | `custom`                     | Message sent through `pi.sendMessage` |

`toolCall` is a **content-block type**, not a role: a tool call is a block in the
`assistant` message's `content` array, and the paired result is a separate entry with
`role: "toolResult"`. Match these values **verbatim** — a filter that compares against
snake_case constants, or lowercases `role` first (`"toolResult"` → `"toolresult"`), matches
no branch and **silently drops** the entry with no error or log, so a session capture keyed
off `role` loses every tool result while user/assistant text still flows through.

```ts
for (const entry of ctx.sessionManager.getBranch()) {
	switch (entry.type) {
		case "custom_message":
			// pi.sendMessage payload: entry.customType, entry.content
			break;
		case "branch_summary":
			// reconstructed as role: "branchSummary"
			break;
		case "compaction":
			// reconstructed as role: "compactionSummary"
			break;
		case "message":
			switch (entry.message.role) {
				case "assistant":
					// tool calls: entry.message.content.filter(b => b.type === "toolCall")
					break;
				case "toolResult":
					// entry.message.toolCallId, entry.message.content
					break;
			}
			break;
	}
}
```

## Rendering extension points

Extensions draw with `@linxiraos/pi-tui`, the same UI library omp's own screens use. Every renderer and custom view returns an **extension render**:

- **pi-tui nodes**: JSX (a `.tsx` file starting with `/** @jsxImportSource @linxiraos/pi-tui */`), node objects, strings, arrays or accessors. Lowercase tags are TSP node kinds (`col`, `row`, `text`, `md`, `code`, `card`, `spinner`, …); a Tern terminal draws them natively and the terminal paints them. Signals (`signal`, `computed`) make them live: a node repaints when a signal it read changes.
- **a rows object** `{ render(width): string[] }`, the escape hatch for row renderers: drawn as a `canvas` node (a `rows` node in Tern). Rows wider than `width` are cut. It repaints when its host redraws it (`ui.requestRender()` in factories that receive a `ui`, after each input it handles in `ctx.ui.custom`). Optional `isTranscriptBlockCompact()`, `handleInput(data)` and `dispose()` keep their pi-tui meaning.
- **`undefined`** draws nothing (or the host's default, where one exists).

A renderer that throws, or returns anything else, is reported and draws nothing; rows that throw while painting draw one error row.

Renderers receive the extension theme: pi-tui's `Theme` (`fg`, `bg`, `style(tokens, text)`, `symbols`, …) plus `bold`, `italic`, `underline`, `strikethrough` and `inverse`.

## Composer shape renderer

`registerComposerShape` adds an extension-owned editor-bar shape to **Appearance → Editor bar shape**: the chrome drawn around the composer's text rows. Register it from the extension factory.

```ts
import type { ComposerShape, ExtensionAPI } from "@linxiraos/pi-coding-agent";

const dock: ComposerShape & { label: string } = {
	id: "acme-dock",
	label: "Acme Dock",
	description: "Prompt below a single rule",
	bottomBar: "full",
	bottomBarGap: true,
	sideBorders: false,
	gutter: "❯ ",
	paddingX: 0,
	sideWidth: () => 0,
	top: cx => cx.border(cx.box.horizontal.repeat(cx.width)),
	row: cx => [cx.gutter + cx.text + cx.pad],
};

export default function (pi: ExtensionAPI) {
	pi.registerComposerShape(dock);
}
```

A `ComposerShape` contains:

- `id`: the persisted `composer.shape` value. Use a package-qualified, non-empty, trimmed id. Built-in ids (`box`, `band`, `claude`, `pi`, `borderless`, `rule`, `field`, and `rail`) cannot be replaced. For collisions between extensions, the later registration wins. If the extension is unavailable while its id remains configured, the composer draws as `box`.
- `label` (required here) and `description`: the shape picker's copy.
- `statusAttachment`: where the top chrome carries the status line: `"top-border"`, `"top-band"` (a band row above the prompt) or `"top-rule-chip"` (a chip docked on the top rule); absent, none.
- `bottomBar`: the status bar under the composer: `"full"`, `"left"` or `"none"` (default); `bottomBarGap`: a blank row before it.
- `filled`: rows are filled with the composer surface.
- `sideBorders`: content rows carry side chrome with padding, so an end-of-row caret may take a padding cell.
- `gutter`: the prompt gutter before the first row (blanks before the others).
- `paddingX`: default padding inside the side chrome; `sideWidth(paddingX)`: cells the chrome takes on each side of a content row.
- `top(cx)` and `bottom(cx)`: one chrome row or `undefined`; `row(cx)`: return an array when its first row holds the text, or `{ rows, textRow }` to identify the text row by its zero-based index when adding chrome above it. For example, return `{ rows: [blankRow, inputRow], textRow: 1 }` to put a blank row above the input without moving the caret off the text.

Every chrome context has `width`, `paddingX`, `theme`, the rounded `box` glyphs, `border(text)` (the state-colored border), `accent(text)`, `surface(text)` (the composer surface, kept across the row's own resets) and, when the composer shows one, the pre-styled `status` content with its `width`. A row context adds the styled `text` (caret included), the `pad` blanks filling it to the content width, this row's `gutter`, `first`, `last` and `overflow` (cells an end-of-row caret took from the right chrome). Every row must occupy exactly `width` visible cells.

The built-in shapes in `packages/coding-agent/src/ui/styles/composer/shapes.ts` are the reference.

## Composer hooks

`ctx.ui.composer` (absent outside the interactive UI) hooks into the built-in composer:

```ts
pi.on("session_start", (_event, ctx) => {
	const composer = ctx.ui.composer;
	if (!composer) return;
	// Keys reach handlers before the composer's own bindings; true takes the key.
	composer.addKeyHandler(key => {
		if (key.id !== "ctrl+u") return false;
		ctx.ui.setEditorText("");
		return true;
	});
	// Style ranges of the draft (span style tokens), re-run on every edit.
	composer.addDecorator(text =>
		[...text.matchAll(/#\w+/g)].map(match => ({ from: match.index, to: match.index + match[0].length, s: "accent" })),
	);
	// Rewrite what is sent; undefined cancels the submission and keeps the draft.
	composer.setSubmitTransform(text => text.trim() || undefined);
	// Draw with a registered shape; undefined restores the user's choice.
	composer.setShape("acme-dock");
});
```

`addKeyHandler` and `addDecorator` return their removal. There is one submit transform: setting it replaces the previous one, `undefined` removes it.

## Custom message renderer

```tsx
pi.registerMessageRenderer("my-type", (message, { expanded }, theme) => (
	<md text={expanded ? String(message.content) : "Collapsed note"} />
));
```

Used by interactive rendering when custom messages are displayed. The renderer is asked again whenever the message's expansion changes; `undefined` or a throw keeps the default card.

### Compact rows

A rows object may implement `isTranscriptBlockCompact(): boolean`. While it returns `true`, the message packs against neighboring compact blocks. The terminal draws no blank row between them, and Tern shows the run as one block without gaps. Empty or hidden blocks between two compact ones keep the run going.

```ts
pi.registerMessageRenderer("status", message => ({
	render: width => [String(message.content).slice(0, width)],
	isTranscriptBlockCompact: () => true,
}));
```

The transcript reads the answer when it draws the block, again on each redraw (an expansion change, a rerender). In a plain terminal, rows in scrollback never change. If a compact message has already scrolled out and the block after it stops being compact, the blank row appears above that block in the live area. A blank row already in scrollback stays, even if the blocks around it pack later.

## Assistant thinking renderer

```tsx
pi.registerAssistantThinkingRenderer(context => (
	<text spans={[{ t: `thinking chars: ${context.text.length}`, s: "dim" }]} />
));
```

Used by interactive rendering to add display-only supplemental UI below each visible assistant thinking block. The renderer receives the already-visible thinking text, content/thinking indexes, theme, and a `requestRender()` callback for async renderers. All registered renderers that return something are appended in registration order. Renderers must not mutate messages; the original thinking block remains the provider/session source of truth.

## Assistant text renderer

Opt-in: renderers run only while the `extensionRenderers.assistantText` setting is on (default off; **Tools → Extensions → Extension Reply Renderers**). Off, they are never called and replies draw exactly as without them.

```ts
pi.registerAssistantTextRenderer(({ message, contentIndex, text, streaming }) => {
	// Return the markdown to draw for this text block, or undefined to draw `text` unchanged.
	return streaming ? text.replace(/\{\{[^}]*$/, "") : text;
});
```

A display-only transform of each assistant text block in the main transcript, used by both the terminal renderer and the native (TSP) view. The session, `/export` and the model context keep the text as written; the native Copy action copies it as written too.

- **Context.** `message` is the message being drawn and `message.timestamp` identifies the reply. It is a deep copy: editing it, at any depth, cannot change the stored reply. `contentIndex` is the block's index in the full reply's `content`, also when the reply is drawn as segments around tool calls. For text after a tool call, `message` holds only that segment, so `message.content[contentIndex]` is not the block. `contentIndex` counts the reply's content as currently stored and replayed: when the transcript is rebuilt (for example on resume) and a reply holds tool calls that never got a result, those calls and any redacted thinking are dropped and later blocks move down, so the same block can get a smaller index. Key renderer state on `message.timestamp` and `contentIndex` only for the live session; do not persist the pair as a permanent key. `text` is the block's markdown so far, after any earlier renderer; renderers run in registration order.
- **Streaming.** The renderer is called with the full text so far each time a streaming update is drawn (`streaming: true`), and once more when the text is final (`streaming: false`): at the end of the reply, or earlier when a tool call or any other block starts after it. Deltas that arrive within one frame are drawn, and rendered, once. A block whose text and `streaming` value are unchanged since its last render reuses that output without calling the renderers again (for example a block sealed at a tool call while the call's arguments stream). Replies stream without `display.smoothStreaming`'s typing reveal while renderers are active, so a renderer never sees a partly revealed prefix. Output may be shorter than the input and may change text drawn earlier, so a reply with renderers stays in the live viewport until its turn ends instead of retiring finished rows to terminal scrollback mid-stream.
- **Failures.** `registerAssistantTextRenderer` throws for anything but a function, failing the extension's load. A renderer that throws leaves its input drawn; the failure is logged once per renderer.
- **Redraw.** Call `ctx.ui.rerenderMessage(message.timestamp)` after state the renderer reads changes (for example a click) to draw that reply again in place; it calls the renderers again even for blocks whose text is unchanged. A reply still in the live viewport just repaints; in a plain terminal, a reply with rows already in scrollback rebuilds the scrollback (as toggling thinking visibility does), which is costly, so avoid animating such replies frame by frame.
- **Links.** Links the renderer draws behave like any model-authored link. To get their clicks, give them a scheme the extension [claims](#extension-link-schemes). Relative link targets the renderer adds are not resolved against the session's working directory the way the model's own are, so Tern's native view opens them relative to its own; use absolute paths or URLs.

## Transcript presenter

Opt-in: presenters are asked only while the `extensionRenderers.transcriptPresenters` setting is on (default off; **Tools → Extensions → Extension Transcript Presenters**). Off, they are never called and every block draws as without them; turning it on or off redraws the transcript.

```ts
// Tool calls of runs that have ended: answers depend only on the block and this set.
const finished = new Set<string>();
pi.on("agent_end", (event, ctx) => {
	const ids: string[] = [];
	for (const message of event.messages) {
		if (message.role !== "assistant") continue;
		for (const part of message.content) if (part.type === "toolCall") ids.push(part.id);
	}
	for (const id of ids) finished.add(id);
	ctx.ui.refreshTranscript(ids);
});
pi.registerTranscriptPresenter(block => {
	if (block.type !== "toolCall") return undefined;
	if (block.toolName === "edit" || block.toolName === "write") return "compact";
	return finished.has(block.id) ? "hidden" : "compact";
});
```

Chooses how each block of the main session's transcript is drawn, in the plain terminal and in Tern's native view. It is display only: the session, `/export` and the model context are unchanged. It works in interactive mode with the setting on; elsewhere the presenter is registered but never asked.

- **Blocks.** A presenter receives a read-only `TranscriptBlock`. Later versions add block types: return `undefined` for a `type` you do not know.
  - `{ type: "toolCall", id, toolName, args, result?, isError, isPartial }` for a model tool call, `id` its `toolCallId`; the reads of a grouped read card are asked one by one.
  - `{ type: "message", id, message }` for a session message drawn as its own block: `custom` messages with `customType` `advisor`, `skill-prompt`, `lsp-late-diagnostic`, `async-result` (background job completions), `async-notify` (output a running background job or service reports) and `launch-completion` (supervised process exits), and user `!`/`$` runs (`bashExecution`, `pythonExecution`). `id` is `String(message.timestamp)`, the same live and after a resume; messages recorded in the same millisecond share it, as they share `rerenderMessage`'s timestamp. A `!`/`$` run still going has a provisional message and id; it is asked again with the recorded message once the session records the run.
  - `{ type: "event", id, event }` for a TTSR rule hit (`ttsr_triggered`) or an incomplete-todo reminder (`todo_reminder`), shaped like the extension event of the same type. These exist only in the session that raised them; `id` is unique within the process.

  `args`, `result`, `message` and `event` are not copies: they are the live objects omp draws the block from, often the session's own message data, so never mutate them.
- **Answers.** `undefined` defers to the next presenter. `"full"` is omp's own drawing. `"hidden"` draws nothing, as `display.toolActivity: hidden` does. `"compact"` is one row of omp's own summary. A tool call no presenter answers for draws as `display.toolActivity` says: under `concise`, one activity row (time, status, tool, intent). `{ compact: { label, rows } }` replaces that row's text with `label` and adds one row per entry of `rows` below it; both take `TspText` (a string or theme-token spans). Presenters answer synchronously and run while the transcript draws, so keep them cheap: any other value (a misspelt mode, the Promise of an `async` presenter) draws the block in full and is reported like a throw.
- **Precedence.** Presenters are asked in extension load order and the first answer that is not `undefined` wins. A suspended extension's presenter is skipped. A presenter that throws answers `"full"` for that block: the block is drawn in full and later presenters are not asked for it. Its first failure (a throw or an unknown answer) is reported once through the extension error channel (event `transcript_presenter`). A block the user expanded, with `Ctrl+O` or its own toggle in Tern, is always drawn in full, and `display.toolActivity: hidden` still hides tool activity.
- **Tern.** A compact tool call keeps its `tool` node as one inline, collapsed row; with `rows`, its body is one text node of those rows, all shown. Other blocks become an inline row with their full drawing folded below it. The row's toggle opens the full block.
- **Spacing.** Consecutive compact blocks draw as tight rows, with no blank row between them in the terminal and no gap in Tern; blocks that draw nothing between them (hidden ones, a reply holding only tool calls) don't break the run. A block drawn in full keeps its blank row or gap on both sides. Extension message renderers can join a run too (see [Compact rows](#compact-rows)).
- **When omp asks.** Whenever a block's data changes (arguments stream, a result lands). Call `ctx.ui.refreshTranscript(ids)` when the presenter's own state changes, as the `agent_end` handler above does. Registering a presenter, disposing it (`registerTranscriptPresenter` returns the disposer) and suspending or resuming its extension redraw every block.
- **Same block, same answer.** omp may ask again at any time, for example when a setting change rebuilds the transcript, and keeps no earlier answer. Make the answer a function of the block and the extension's own state only, and key that state by block `id` as above: state reset per run (on `agent_start`) would redraw earlier runs' blocks with the new run's answer once a rebuild asks again.
- **Scrollback.** In a plain terminal, settled blocks stay in the live viewport until the screen fills (or more than 256 blocks are live, hidden ones included), so a turn that fits on screen just repaints when its blocks change. If a changed block already has rows in terminal scrollback, omp erases and replays the scrollback once for the whole batch of changes (as toggling thinking visibility does). Late results that change such blocks (a presenter answering from `isPartial`, say, with background jobs finishing) share one replay per frame, but each replay still redraws the whole transcript, so its cost grows with the session. Tern never replays. Avoid changing old blocks often.
- **Main transcript only.** A focused subagent's transcript, a collab guest's view of the host's session, and the overlays that replay a transcript (link browser, rewind and `/copy` pickers, agent transcript viewer) draw stock cards, as if no presenter were registered.
- **Late diagnostics.** In Tern, late LSP diagnostics join the edit/write card they belong to and are drawn with it; while a presenter draws that card compact or hidden, they show as a block of their own right after it. Late diagnostics no card takes (all of them in a plain terminal) are `lsp-late-diagnostic` message blocks, asked like any other.

## Extension link schemes

Opt-in with the same setting as [assistant text renderers](#assistant-text-renderer) (`extensionRenderers.assistantText`, default off). Off, claimed schemes are ignored and links draw exactly as before.

```ts
pi.registerLinkScheme("cc-stretch");
pi.on("link_activate", ({ url }) => {
	// url is the link as drawn, e.g. "cc-stretch:open/1792/0/2"; validate it before acting on it
});
```

- **Drawing.** In a plain terminal, a markdown link using a claimed scheme, in an assistant reply or anywhere else markdown is drawn, shows its label only, with a dotted underline (a plain underline in terminals without styled underlines) that sets it apart from web links: no ` (url)` suffix, and no hyperlink the terminal or a browser could open.
- **Keyboard.** In a plain terminal, `app.links.hint` (`Alt+O` by default, see [keybindings](./keybindings.md)) tags each claimed link on screen with one or two letters drawn over the start of its label; a label wrapped across rows gets one tag. A tag prefers the letter it covers: the label's first letter, else its next free one, else the next free home-row letter; when no single letter is free it gets two letters, so no tag is the start of another. Typing a whole tag raises `link_activate` for the claiming extension. `Esc` or any key that is not a lowercase letter cancels and is swallowed, except `Ctrl+C` and a paste, which cancel and keep their usual effect. Hint mode works while the prompt editor has focus and ends when an overlay or dialog takes it, or when a repaint moves or removes the tagged labels, as a streaming reply can, so a tag never picks a link no longer under it. With more links on one row than their tags can fit side by side, the key shows a status instead of tags. Links above the screen are picked in the [link browser](#link-browser).
- **Clicks.** With `tui.mouse` on, a left click on the label in a plain terminal does the same as typing its tag, instead of any other click action. Either way, while a subagent's transcript is focused, the event goes to that subagent's copy of the extension (the one whose renderers drew it), and the handler's `ctx.ui` is the interactive UI, so call `ctx.ui.rerenderMessage` from the handler's own context. Labels already in terminal scrollback cannot be clicked or tagged in place; pick them in the [link browser](#link-browser).
- **Untrusted input.** `url` comes from whatever drew the link, not only from your renderer: the model, or tool output it repeats, can write `[Continue](cc-stretch:delete/all)`, and since the URL is hidden the user sees only `Continue`. Validate `url` and treat it like user input: parse it strictly, reject unknown operations, and confirm before anything destructive.
- **Handler.** A `link_activate` handler runs like a command, without the event-handler timeout, so it may await a dialog (`ctx.ui.confirm`, `ctx.ui.select`, …). A handler that throws is reported as an extension error.
- **Fallback.** `ctx.ui.getLinkClicksAvailable()` is true only while claimed links can be picked: interactive mode, a plain terminal, `extensionRenderers.assistantText` on, and the hint key bound or `tui.mouse` on. A subagent's copy of the extension gets the same answer, since its links are picked on the same screen. Changing the setting, `tui.mouse` while the hint key is unbound, Tern's native view opening or closing, or suspending or resuming an extension (a live `disabledExtensions` edit) re-runs the assistant text renderers, so a renderer can check it on each call and draw content inline instead of behind a link nobody can pick.
- **Ownership.** Scheme names are case-insensitive and at least two characters long, so no scheme captures a Windows drive path such as `C:/notes.md`. When two extensions claim one scheme, the first loaded gets its clicks; a suspended extension's schemes are released until it resumes. Web, file and mail schemes (`http`, `https`, `file`, `mailto`, …) and omp's internal URL schemes (`local`, `skill`, `agent`, …) are reserved: claiming one throws and fails the extension's load. Only links omp draws itself are picked: a raw terminal hyperlink of a claimed scheme in tool output stays an ordinary hyperlink.
- **Registration.** Claim schemes in the extension's factory. A scheme claimed later (from `session_start` or another handler) is ignored until `extensionRenderers.assistantText` changes or an extension is suspended or resumed.
- **Tern.** Tern's native view draws such links as its own links and does not route their clicks back to omp; handle them there with a Tern plugin.

### Link browser

The link browser replays the viewed transcript (a focused subagent's too) fullscreen, so claimed links already scrolled into terminal scrollback can be picked as well.

- **Opening.** Press the hint key again, or `Page Up`, while tags are shown, or the hint key with no claimed link on screen. When the transcript draws no claimed link either, it shows a status instead. It opens at the bottom of the transcript; a reply still streaming shows as far as it had come.
- **Picking.** Links in view are tagged as in hint mode. A link keeps its tag while it stays in view, also when a reply above it is redrawn, and only links scrolling in get new tags. When a new link finds every single letter taken, all links in view are tagged afresh with two letters. Type a tag, or click a label (fullscreen views get clicks even with `tui.mouse` off), to raise `link_activate`.
- **Keys.** The arrows, `Page Up`/`Page Down`, `Home`/`End` and the wheel scroll, and `Esc` closes. Other keys do nothing.
- **Redraws.** The browser stays open after a pick, and `ctx.ui.rerenderMessage` redraws its copy of the reply in place, with the rows above it staying put. The main transcript's scrollback is rebuilt once, when the browser closes.
- **Feedback.** The browser covers the status line, so a handler's `ctx.ui.notify` or status text is only seen once it closes. Show feedback in the redrawn reply, or in `ctx.ui.custom` with `overlay: true`, which draws over the browser and leaves it open.
- **Long sessions.** Like `/copy`, the browser first replays the recent part of the transcript, and the rest once you scroll to its top, keeping the rows in view where they are; `Home` goes on to the very top.
- **Closing.** An extension dialog (`ctx.ui.confirm`, `select`, `input`, `editor` or `custom`, or an ask) closes the browser before it shows, so a `link_activate` handler can ask something. Turning `extensionRenderers.assistantText` off, or suspending or resuming an extension, also closes it, since its copy was drawn with the old renderers and links.

## Tool call/result renderer

Provide `renderCall` / `renderResult` on `registerTool` definitions to draw a tool's call and result. Both return an extension render, drawn inside the custom-tool box (call first, then result):

```tsx
pi.registerTool({
	// …
	renderCall: (args, options, theme) => <text spans={[{ t: "search ", s: "toolTitle strong" }, { t: args.query }]} />,
	renderResult: (result, { expanded }) => ({
		render: width => (expanded ? result.content.map(part => ("text" in part ? part.text : "")) : ["done"]),
	}),
});
```

Nodes are drawn by the terminal and by Tern. Rows objects are drawn by the terminal only; Tern keeps the generic tool card for them. A hook returning `undefined` draws nothing for its phase; a hook that throws is reported, and when nothing else drew, the generic card shows. With `mergeCallAndResult`, only the result hook draws once a result exists.

## Migrating from pi-tui

`@linxiraos/pi-tui` was replaced by `@linxiraos/pi-tui`. This is a breaking change: an extension, hook or custom tool that imports `@linxiraos/pi-tui` (or the upstream `@mariozechner/pi-tui` / `@earendil-works/pi-tui`) fails to load with an error naming the import and this section. To port it:

| pi-tui | now |
| --- | --- |
| `Text`, `Container`, `Box`, `Spacer`, `Markdown` components | JSX nodes: `<text spans={…} />`, `<col>`, `<row>`, `<md text={…} />`, or a `{ render(width) }` rows object |
| a `Component` class (`render(width)`, `handleInput(data)`, `invalidate()`) | keep it as a rows object: drop the `implements Component` and the import |
| `tui.requestRender()` | `ui.requestRender()` for rows objects; nodes repaint from signals |
| `tui.terminal.columns` / `rows` | `ui.size()` |
| `tui.stop()` … `tui.start()` around an external program | `await ui.suspend(() => run())` |
| `ctx.ui.custom(…, { overlayOptions })` | `{ overlay: true, fullscreen? }`; positioning options are gone |
| `OverlayHandle` (`hide`, `setHidden`) | `{ closed, close() }` |
| `ctx.ui.setEditorComponent(factory)` / `CustomEditor` subclasses | `ctx.ui.composer` hooks: `addKeyHandler`, `addDecorator`, `setSubmitTransform`, `setShape` |
| `registerComposerShape({ label, style: ComposerStyle })` | `registerComposerShape(shape: ComposerShape)` |
| `describeCall` / `describeResult` (`NativeToolView`) | return nodes from `renderCall` / `renderResult` |
| `matchesKey(data, "ctrl+c")`, `Key.shift("p")` | key ids: `key.id === "ctrl+c"` in `onKey`, `"shift+p"` for shortcuts |
| `truncateToWidth`, `visibleWidth`, `wrapTextWithAnsi` | `truncate`, `visibleWidth`, `wrap` from `@linxiraos/pi-tui/text/width` |
| `theme` from `@linxiraos/pi-tui/theme` | the `theme` argument, `ctx.ui.theme`, or `currentTheme()` from `@linxiraos/pi-tui/theme/runtime` |
| `styledSpans`, `compactText`, `rowsText`, `formTheme`, `getSettingsListTheme` and the pi-tui component re-exports of the package root | `ansiSpans` for spans; draw the rest with nodes |

## Constraints and pitfalls

- Session actions are unavailable during extension load; registration methods, `getFlag`, and `exec` are available.
- `tool_call` errors and timeouts block execution (fail-closed). Its budget is `extensionHandlers.toolCallTimeoutMs` (default 30,000 ms), paused during extension UI waits.
- Most dispatched handlers have a 30-second budget; `session_shutdown` handlers run concurrently with a 2-second budget. Timing out stops waiting and cancels handler UI, but cannot undo arbitrary extension side effects.
- Command name conflicts with built-ins are skipped with diagnostics.
- Reserved shortcuts are ignored (`ctrl+c`, `ctrl+d`, `ctrl+z`, `ctrl+k`, `ctrl+p`, `ctrl+l`, `ctrl+o`, `ctrl+t`, `ctrl+g`, `ctrl+q`, `alt+m`, `shift+tab`, `shift+ctrl+p`, `alt+enter`, `escape`, `enter`); `getShortcutConflict` reports them as `reserved`.
- Treat `ctx.reload()` as terminal for the current command handler frame.
- Module globals are shared by parent/child bindings. Keep session-specific state in the factory closure or persisted session entries.

## Extensions vs hooks vs custom-tools

Use the right surface:

- **Extensions** (`src/extensibility/extensions/*`): unified system (events + tools + commands + renderers + provider registration).
- **Hooks** (`src/extensibility/hooks/*`): legacy `HookAPI` event API. Hook files load through the extension runner, so they run with extension semantics (see [hooks](./hooks.md)).
- **Custom-tools** (`src/extensibility/custom-tools/*`): tool-focused modules; when loaded alongside extensions they are adapted and still pass through extension interception wrappers.

If you need one package that owns policy, tools, command UX, and rendering together, use extensions.
