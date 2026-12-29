# Operation recording and script-tool composition

`/macro` is the negotiation surface between the user and the main agent for a repeated operation. It records a **draft**; the main agent then simplifies that draft and composes a real reusable tool through Zeta's existing creation modes.

## 1. Record the negotiation draft

```text
/macro record <name>
# perform or demonstrate the operation
/macro stop
/macro show <name>
/macro list
/macro status
/macro delete <name>
```

- Drafts are saved under `<cwd>/.zeta/macros/<name>.json`.
- Each step records the successful top-level tool name, its final arguments, and the start-to-start delay in milliseconds.
- Internal/interactive tools (`ask`, `yield`, `todo`, `tracking_update`) are not recorded.
- A draft is an input for review, not an executable subagent tool.

## 2. Compose the reusable tool

Read the draft (`/macro show <name>` or the JSON file), remove redundant steps, extract parameters, and write the real tool in one of the existing creation modes:

### TypeScript: session dev plugin

Use `plugin_manager` (main agent / interactive session or first-level Team persona):

1. `action: "scaffold"` with a plugin name to create `index.ts`.
2. Edit `index.ts` to register a tool with the simplified steps and parameters.
3. `action: "validate"`, then `action: "load_dev"`.
4. Later edits reload at the end of the next turn or through `action: "reload"`; `action: "discard"` removes the plugin.

The tool implementation can call other tools, use parameters, and pace fixed click/shortcut flows with millisecond waits (for example `await Bun.sleep(5)`). See [`plugin_manager`](./tools/plugin-manager.md).

### Python or JavaScript: eval kernel-defined tool

With `eval.tools.enabled=true`, define a tool in an `eval` cell:

- Python: `@tool(name="...", description="...")` with typed parameters.
- JavaScript: `tool(fn, { name, description, parameters })`.

Expose it to a subagent through `task`'s `tools` field (or `agent()`/`workpool()`). The script runs inside the parent kernel and can call operation tools through the existing bridge; use `time.sleep(ms / 1000)` or `await Bun.sleep(ms)` for accelerated fixed-flow verification. See [`eval`](./tools/eval.md#kernel-defined-tools-tool--toolfn).

## 3. Give it to a clean subagent

Create or edit a clean agent preset (`prompt-mode: clean`) whose explicit `tools` list names the composed tool. Clean subagents admit explicitly supplied eval-defined custom tools only when named in `tools`; ambient coding tools and prompts stay suppressed. See [`manage_agent`](./tools/manage-agent.md) and [task agent discovery](./task-agent-discovery.md).
