# Extension Tool Authoring

Back to [extensions](./extensions.md).

## Tool authoring details

`registerTool` uses `ToolDefinition` from `types.ts`. Its `parameters` field accepts omptype schemas; the injected TypeBox compatibility shim remains available for legacy extensions.

Prefer registration in the factory, but tools discovered later (for example in
`session_start`) are also mounted into the live registry. Registrations made
inside a dispatched event handler are flushed before that handler completes;
`await pi.setActiveTools(...)` also waits for pending registration. Restricted
children do not admit extension tools, including late registrations. Host-RPC
and SDK custom tools retain precedence over conflicting extension tools.

Current `execute` signature:

```ts
execute(
	toolCallId,
	params,
	signal,
	onUpdate,
	ctx,
): Promise<AgentToolResult>
```

### Adding passive context after a tool call

A `tool_call` handler can return `additionalContext` without changing the tool result:

```ts
pi.on("tool_call", async event => {
	if (event.toolName === "search") {
		return { additionalContext: "Use this result before searching again." };
	}
});
```

`additionalContext` carries trusted handler-authored instructions for the next provider request. The
host emits them after the tool results with developer/system priority where the selected transport
supports it. Repeats (compared ignoring surrounding whitespace) are dropped at two levels: a handler value
identical to an earlier handler's on the same call, and a call's joined context identical to an earlier
call's in the same batch. Raw tool output and other untrusted data must stay in the ordinary tool result.

Distinct non-empty context from every non-blocking handler is preserved in registration order. OMP waits
until the tool batch settles, then emits the context after the corresponding tool results in
assistant tool-call order and before the next provider request. Handler context is delivered only when
the call actually runs and returns a non-error result: if the call is blocked by this or a later
handler, denied at the approval prompt, skipped by an interrupt, or fails, its collected context is
discarded.

Registered tools can add context during execution through
`ctx.addAdditionalContext?.("...")`. Context a tool adds itself is kept even when the tool then
returns an error. Within one call, the tool's own context (including tools run as commands inside a nested `bash` call) comes before `tool_call` handler context.
Calls Cursor executes on its exec channel deliver context after their buffered results, on the next
provider request.

### Delegating to a native built-in (`ctx.invokeTool`)

A tool that re-registers a built-in name (e.g. wrapping `write` to add logging or a policy check) can
run the original instead of reimplementing it. When your registered tool shadows a built-in, the `ctx`
passed to `execute` carries:

```ts
ctx.invokeTool?<TDetails>(
  params: Record<string, unknown>,
  options?: { signal?: AbortSignal; onUpdate?: AgentToolUpdateCallback },
): Promise<AgentToolResult<TDetails>>
```

It runs the **native** built-in of the same name as your tool (delegation is same-tool only, so it
cannot reach an arbitrary target or escalate past the approval already granted for this call) and
returns its result, including the native tool's own side effects and internal bookkeeping.
By default it inherits the outer call's abort signal, progress callback, and tool/provider
metadata; explicit `signal` / `onUpdate` options override those channels. It is
present only when a native built-in of that name exists — `ctx.invokeTool` is `undefined` for a
net-new tool that shadows no built-in. The native call is not re-gated, since it is the same tool you
are already approved as, and delegation depth is guarded against accidental self-recursion.

Template:

```ts
const z = pi.zod;

pi.registerTool({
	name: "my_tool",
	label: "My Tool",
	description: "...",
	parameters: z.object({}),
	hidden: false,
	defaultInactive: false,
	deferrable: false,
	async execute(_id, _params, signal, onUpdate, ctx) {
		if (signal?.aborted) {
			return { content: [{ type: "text", text: "Cancelled" }] };
		}
		onUpdate?.({ content: [{ type: "text", text: "Working..." }] });
		return { content: [{ type: "text", text: "Done" }], details: {} };
	},
	onSession(event, ctx) {
		// reason: start|switch|branch|tree|shutdown
	},
	renderCall(args, options, theme) {
		// optional: pi-tui nodes, a { render(width) } rows object, or undefined
	},
	renderResult(result, options, theme, args) {
		// optional: same contract as renderCall
	},
});
```

`renderCall`'s `options` argument also answers the `Theme` API, so tool renderers ported from upstream pi — declared `renderCall(args, theme, context)` — style correctly without being rewritten.

`tool_call`/`tool_result` intercept registry tools in `sdk.ts`, including built-ins
and extension/custom tools; an approval-policy denial can short-circuit before
`tool_call`, and blocked/denied calls do not execute or emit a normal post-execution result hook.

Additional `ToolDefinition` fields include:

- `hidden`, `defaultInactive`: opt out of automatic activation unless explicitly requested.
- `loadMode`: `"discoverable"` for new tool names by default; known essential built-in names retain `"essential"` when re-registered without an explicit mode (see `tools/essential-tools.ts`). Explicit modes win.
- `deferrable`, `readsSkillUris`, `strict`.
- `approval`: defaults to `"exec"`; accepts a tier, a decision object, or a function of the arguments.
- `mcpServerName`, `mcpToolName`, `legacyName`, `sourcePath`: discovery, approval, and provenance metadata.
- `shellEnv`: environment values for the interactive user-shell surface.
- `renderCall`, `renderResult`: pi-tui nodes or rows (see [Tool call/result renderer](#tool-callresult-renderer)).

### File write fallback (`registerFileWriteFallback`)

`write`, `edit` and `apply_patch` perform the real byte-write to an ordinary file
path through one shared primitive
(`file ? file.write(content) : Bun.write(dst, content)`). When that primitive fails
with a permission error (`EPERM`/`EACCES`/`EROFS` — every other error, such as
`EISDIR`, is unaffected), the coding agent consults handlers registered
via `pi.registerFileWriteFallback` before giving up:

```ts
import type { FileWriteFallbackHandler } from "@linxiraos/pi-coding-agent";

const writeThroughBroker: FileWriteFallbackHandler = async (req, ctx) => {
	// req: { dst: string; content: string; cause: unknown; sessionId: string | undefined }
	const ok = await myPrivilegedWriter.write(req.dst, req.content);
	return ok;
};

pi.registerFileWriteFallback(writeThroughBroker);
```

Handlers run in registration order; the first one to resolve `true` counts as the
bytes being durably on disk, and the native tool continues exactly as if its own
write had succeeded — including recording its file snapshot under the real
destination path, so a later hashline `edit` on that path keeps working. A
throwing handler is logged and skipped in favor of the next one — per handler, so a
later handler registered by the same extension still runs; if every handler
returns `false` (or none are registered), the original error is rethrown.
When Bun masked a denied parent `mkdir` as `ENOENT`, the recovered denial is
attached as the original error's `cause` if it has none. Intended for a host
that embeds the agent inside a sandbox denying direct filesystem writes but
exposing a privileged write channel.

`req.dst` is the **symlink-resolved** destination, not the path the tool was given.
The kernel follows every component above the last, so `ws/link/file` under a
`ws/link -> /elsewhere` link lands outside `ws` while still looking in-workspace, and
a prefix allowlist in your handler would pass on that innocent-looking path. For a
write the final component is followed too, so it is resolved as well; for a delete it
is not, because `unlink` removes a link rather than what it points at (so a delete
`req.dst` may itself name a link). Treat `req.dst` as authoritative and do not
re-derive the target from anything else. When the real destination cannot be
established — a dangling final link, or an ancestor this process may not resolve — no
handler is consulted at all and the original error is rethrown, because there is no
destination to hand a privileged writer.

Two details matter when the destination is outside what the host allows:

- **A missing parent directory.** `Bun.write` creates missing parents itself, and
  when that `mkdir` is the operation being denied it reports the subsequent
  `open()`'s `ENOENT` rather than the denial. The agent redoes the `mkdir`
  explicitly to recover the real errno, so this still reaches a handler — with
  `req.cause` set to the `mkdir` denial. In that case `req.dst`'s parent does not
  exist yet and the handler is responsible for creating it. An `ENOENT` with a
  genuinely creatable or invalid parent is not diverted. (`apply_patch` creates the
  parent as a separate step before writing; that `mkdir` tolerates a denial when a
  fallback is registered, so the write still reaches the handler.)
- **A hashline `MV`.** `edit`'s move writes its destination directly rather than
  through the LSP writethrough. It is routed to the same handlers, and the source
  unlink goes to the delete seam below, so a move out of a directory you cannot
  write completes too.

This is deliberately not an interception of every write the agent can make. A
permission error from these surfaces as it does today, with no handler consulted:

- `write` to an archive member (`foo.zip:entry`) or to a SQLite row. Neither is a
  byte-write to `dst`: an archive rewrite reads the whole archive, replaces one
  entry, writes a temp file and renames over the original, so what lands is a whole
  binary container rather than the string the tool was handed; a SQLite write is a
  row operation inside the database engine with no byte payload at all. Brokering
  either needs a different request shape than "these bytes belong at this path".
- The ACP bridge's `writeTextFile`, which hands the write to a remote client.
- The `lsp` tool's own writes: applying a workspace edit or code action, and the
  Biome formatter, which writes the buffer and then shells out to `biome format
--write` — a subprocess write no in-process seam can reach.

### File delete fallback (`registerFileDeleteFallback`)

Removing a file is a different primitive from writing one, and it has its own seam:

```ts
pi.registerFileDeleteFallback(async (req, ctx) => {
	// req: { dst; cause; confirmedFile; sessionId } — no `content`.
	return await myPrivilegedWriter.unlink(req.dst);
});
```

It covers `edit`'s `REM`, the source side of a hashline `MV`, and `apply_patch`'s
delete op, and follows the same rules as the write seam: same permission codes, first
`true` wins, a throwing handler is skipped, the original error is rethrown if none
succeed, and nothing happens at all when no handler is registered. Two differences:

- **`ENOENT` is never diverted.** Nothing is created on the way to an unlink, so a
  missing file genuinely is missing — `REM` turns it into a not-found error.
- **A handler must unlink, never remove recursively.** `unlink` on a directory reports
  `EPERM` on macOS, which is indistinguishable from a sandbox denial by error code
  alone, so the seam `lstat`s the target and refuses to divert a directory. But when
  the target's own metadata sits behind the same boundary that denied the unlink —
  the common sandbox case — that check cannot be resolved, and `req.dst` may then be a
  directory. `req.confirmedFile` is `true` only when the seam positively established
  the target is a plain regular file; a symlink reports `false` too, since unlinking a
  link is fine but resolving it acts on something else entirely. A privileged helper
  that recursively removes `req.dst`, or realpaths it first, would act far outside
  what a tool that only ever removes one file asked for.

**Registering for deletes is deliberately separate from registering for writes.** A
write handler brokers `req.content` to `req.dst`; if a delete request reached it, the
missing content invites brokering an empty write and _truncating_ the file that was
meant to be removed. A write-only handler therefore never sees a delete.

Two lifecycle constraints, which apply to both seams:

- **Register during extension load** (from the default factory), like other
  `register*` calls. Handlers are installed when `ExtensionRunner.initialize` runs;
  an extension that registered nothing by then is skipped entirely, so a first
  registration made later never takes effect. The `ctx` a handler receives is built
  per invocation, not captured at install time, so `ctx.cwd` and `ctx.hasUI` describe
  the session as it is when the mutation is denied — a workspace change (`/move`) is
  reflected in the next request rather than pinned to load time.
- **The registries are process-wide.** A process can host several sessions (a subagent
  gets its own runner), so a handler may be consulted for a denied write or delete
  from any session in the process — not only the one whose extension registered it.
  This is deliberate: a host that registers once in its top-level session still
  expects its subagents' writes brokered, including sessions without inherited
  extension factories. Restricted children retain parent-loaded hooks but do not
  discover ambient extensions. `req.sessionId` names the session that issued the
  mutation (`undefined` when it did not come from a tool call), and
  `ctx.sessionManager.getSessionId()` names the handler's own — compare them to make
  the decision per session. It matters most before prompting: `ctx.ui` belongs to the
  handler's session, not necessarily to the one being asked about. Handlers are
  removed on `session_shutdown`.

With nothing registered none of this engages: the primitive runs exactly as it did
before and performs no extra syscalls.
