# Settings

`omp` resolves settings from built-in defaults, a persistent global config file, optional project-local config, one-shot CLI overlays, and in-memory runtime overrides. Reach for project settings when one repository needs a different provider set, model role, tool policy, memory backend, or UI behavior than your global defaults — without touching your machine-wide configuration.

Settings are stored as plain YAML mappings. Every key, its type, default, and enum values come from its setting definition (declared with `register(...)` next to the owning feature, e.g. `packages/coding-agent/src/tools/settings.ts`, and collected by `packages/coding-agent/src/config/all-settings.ts`). `omp config` exposes the complete schema; the interactive `/settings` panel exposes entries with supported UI editors. Some entries are conditional; numbers and arrays without UI choices remain config-file-only unless the setting opts into the panel's JSON editor (such as `contextFiles.extra`).

- For model/provider credentials, `.env` files, and the env-var table that resolves API keys, see [Providers](./providers.md).
- For custom model definitions in `models.yml`, see [Models](./models.md).
- For instruction files discovered into the agent context (`AGENTS.md`, `.zeta/`, etc.), see [Context files](./context-files.md).
- For the full catalog of environment variables, see [Environment variables](./environment-variables.md).
- For prompt words that activate specialized per-turn behavior, see [Magic keywords](./magic-keywords.md).

## External-agent settings (`externalAgents.*`)

External-agent dispatch (ADR-0214) stores its defaults and consents in the
regular settings layers:

- `externalAgents.enabled` (boolean, default `true`) — expose detected catalog
  entries to `task`/Team dispatch. Detection never starts an agent.
- `externalAgents.consent` (record) — persisted per-agent decisions
  (`always`/`deny`); `Allow once` is never stored. If unset, launch is denied
  until the owner explicitly grants Always allow. Revocation removes the entry.
- `externalAgents.audit` (array) — append-only `{ agentId, decision, at, by }`
  records (`allow_once`, `always_allow`, `deny`, `revoke`).
- `externalAgents.defaults` (record) — per-agent default `{ model?, authMethod?,
  cwdPolicy?, envRefs? }`; `envRefs` values must be `auth:<provider>`
  references resolved through the credential broker, never literal secrets.

The settings page is not the only surface: the AI can propose detection and
safe defaults with explicit consent. Credential login prompts, vendor installer
execution, auth-gateway bearer tokens, and consent revocation confirmation stay
user-only (see `document/agents/surface/external-agent-dispatch.md`).

## Where settings live

| Scope             | Path                                                  | Read behavior                                                                                                                            | Write behavior                                                                                                                                                                   |
| ----------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global            | `~/.zeta/agent/config.yml` (or existing `config.yaml`) | The main persistent settings file. `config.yml` is the canonical write target; an existing `config.yaml` is loaded and updated in place. | `/settings`, `omp config set`, and `omp config reset` write here.                                                                                                                |
| Global legacy     | `~/.zeta/agent/settings.json`                          | Considered for migration only when neither main YAML filename exists.                                                                    | Not written; renamed to `settings.json.bak` after a non-empty migrated YAML file is successfully saved.                                                                          |
| Project           | `<cwd>/.zeta/config.yml` (plus `.zeta/settings.json`)   | Loaded when the process working directory has a non-empty `.zeta/`.                                                                       | Settings commands do not write arbitrary project keys. With `modelRoleStorage: project`, model-selector role assignments update only `modelRoles` here; edit other keys by hand. |
| Project legacy    | `<cwd>/.zeta/settings.json`                            | Still read; project `config.yml` is merged on top of it.                                                                                 | Not written by settings commands.                                                                                                                                                |
| CLI overlay       | Any file passed with `--config <file>`                | Loaded after global and project settings, for that one process. Repeatable.                                                              | Never persisted.                                                                                                                                                                 |
| Runtime overrides | In-memory only                                        | Set by settings overrides such as `--approval-mode`, role flags, and feature env vars.                                                   | Never persisted.                                                                                                                                                                 |

The global paths above describe the default profile. `omp --profile work` selects `~/.zeta-work/agent` instead, isolating settings, auth, sessions, and caches; the `work` root is a sibling of `~/.zeta`, not a child of its `profiles/` tree. Other named profiles use `~/.zeta/profiles/<name>/agent`. `ZETA_PROFILE` also selects a profile; `PI_PROFILE` is its compatibility fallback only when `ZETA_PROFILE` is absent. An explicit `--profile` wins over both, and `--profile default` selects the default profile. As a launch shortcut, a first token `work` or `personal` is the same selection (`zeta work`, `zetacode work`, `zeta personal`, `zetacode personal`); use `--` for a literal prompt (`zetacode -- work`), and do not combine the short form with a different `--profile`.

`PI_CODING_AGENT_DIR` relocates the default profile's agent directory, including `config.yml` and its agent data. Named profiles derive their own agent directory and ignore this override. Use `omp config path` (or `omp --profile work config path`) to print the active settings directory.

On Linux and macOS, configured `XDG_DATA_HOME`, `XDG_STATE_HOME`, and `XDG_CACHE_HOME` can redirect data/state/cache when the corresponding `omp` directories exist. Named profiles require the corresponding `omp/profiles/<name>` directory. This does not move `config.yml`: it stays under the active agent directory, while `agent.db` and other categorized data may live elsewhere. `omp config init-xdg` creates the base directories but does not migrate files or set environment variables.

Native project settings are intentionally scoped to the process working directory's `.zeta/` folder — settings discovery does **not** walk ancestor directories looking for the nearest `.zeta/`. Other tools' settings files (for example `.claude/settings.json`) are not merged into `omp` settings.

## Interface mode (`ui.mode`)

`ui.mode` selects the interface density shared by the TUI, the web/Pages settings panel, and Zeta Terminal's structured settings (`app:uimode`). Values are `simple` and `advanced`; the default is `advanced` so existing users keep every row. Simple mode narrows the `/settings` panel to curated core rows and hides empty tabs and groups; the TUI settings search reports how many additional advanced rows match, and the Pages Settings panel shows a Simple/Advanced toggle in its header. `/settings` → Appearance → General → Interface Mode (or the Pages/Terminal toggle) switches live. Every setting remains addressable by name through the CLI and API in either mode.

## Config file formats

The canonical global file is YAML at `config.yml`; `config.yaml` is accepted as a compatibility filename. The generic config loader used for other files (for example `models.yml`) accepts `.yml`, `.yaml`, `.json`, and `.jsonc`:

- When a `.yml`/`.yaml` path is requested and only a sibling `.json` exists, it is migrated to YAML automatically (idempotent, once per process).
- `.json` and `.jsonc` configs are read as-is, with no migration.
- Empty YAML (or YAML `null`) is treated as an empty settings mapping. Other non-mapping top levels are invalid. On writable startup, `omp` moves a syntactically invalid or non-mapping persistent settings file to a uniquely named `.broken-*` backup and exits with the original error and backup path. A `--config` overlay with a bare array/scalar is also a hard error, but is not moved.
- Invalid values for ordinary schema entries warn and read as their schema defaults. Settings with explicit validators, such as per-agent compaction triggers or provider concurrency limits, can reject the configuration instead. Unknown keys in hand-written files are not a substitute for a registered setting.

## Reading and writing settings

Use the interactive `/settings` panel inside a session, or the `omp config` command from a shell. The CLI reads effective values including setting environment variables. The panel shows and edits merged settings-layer values, not environment-supplied values; descriptions note active env overrides so env credentials are never pre-filled or persisted. Ordinary persistent writes land in the **global** file; model-selector role changes are the exception when `modelRoleStorage: project` (see [Where writes go](#where-writes-go)).

```bash
omp config list                 # all settings with current effective values
omp config list --json          # same, machine-readable
omp config list --scope global --json   # only what config.yml sets, as written
omp config get theme.dark       # one value
omp config get theme.dark --json
omp config set compaction.enabled false
omp config set defaultThinkingLevel medium
omp config reset steeringMode   # remove a key from config.yml so its default applies
omp config path                 # print the active agent directory
```

For users who want the full first-run animation on normal launches, set `startup.showSplash`:

```bash
omp config set startup.showSplash true
```

This only controls the startup splash animation. It does not rerun setup or change setup state, and `startup.quiet: true` still suppresses all startup chrome including the splash.

### Subcommands

| Command                        | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `omp config list`              | Print every setting grouped by tab, with its current value and type. `--json` emits an object keyed by setting path with `{ value, type, description }`. Configured credential fields are masked as `********` in human output; in JSON their `value` is omitted and `redacted: true` is emitted. With `--scope global` or `--scope project`, it lists only the keys that layer (`config.yml`, or the project's settings files for the current directory) sets, with the values as the layer holds them: path-scoped arrays (`enabledModels`, `disabledProviders`) keep their `{ path, … }` entries instead of resolving them for the current directory, and `--json` emits `{ value, type, description }` per key. Defaults, other layers and environment variables are not consulted. |
| `omp config get <key>`         | Print the effective value of one key. Unknown keys exit non-zero. `--json` emits `{ key, value, type, description }`. This is an explicit single-key request, so credential values are returned unmasked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `omp config set <key> <value>` | Parse `<value>` against the key's schema type, write it to the global main YAML file, and print the value written. When another source still supplies the effective value, it says which instead (`--json`: `overriddenBy` is the env var name, or `project`, `overlay`, or `runtime`; `fallbackEnv` names a fallback env var used while the saved value is blank).                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `omp config reset <key>`       | Delete the global key, allowing another configured layer or the schema default to apply. Prints the resulting effective value, masking non-empty credentials as `********`; JSON omits a credential's `value` and emits `{ key, redacted: true }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `omp config path`              | Print the active agent directory (honors `PI_CODING_AGENT_DIR`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `omp config init-xdg`          | On Linux and macOS, create the `omp` directories under the effective XDG data, state, and cache homes. It does not move existing files or set the XDG environment variables. Other platforms exit non-zero.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

`omp config` with no subcommand lists settings. `--help` or `-h` displays command help. The `--json` flag is accepted by `list`, `get`, `set`, and `reset`. `--scope` is accepted by `list` only.

### Value parsing

`omp config set` parses the value string according to the target key's schema type. The string is trimmed first.

| Type    | Accepted input                                       | Notes                                                                                                |
| ------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| boolean | `true`, `false`, `yes`, `no`, `on`, `off`, `1`, `0`  | Case-insensitive. Anything else is rejected.                                                         |
| number  | Any finite JavaScript number                         | `Infinity`/`NaN` are rejected.                                                                       |
| enum    | One of the key's allowed values, bare or JSON-quoted | Must match exactly; the error lists the valid values.                                                |
| array   | A JSON array                                         | e.g. `'["anthropic","openai"]'`. Must parse and be an array.                                         |
| record  | A JSON object                                        | e.g. `'{"bash":"prompt"}'`. Must parse and be a non-array object.                                    |
| string  | Bare text or a JSON-quoted string                    | Bare text is trimmed; JSON string contents are decoded. Multi-word arguments are joined with spaces. |

Keys must match a real schema path exactly. There is no shorthand — set `theme.dark`, not `theme`.

Setting-specific normalization and validation still apply after parsing. For example, provider concurrency limits must be positive numbers and are floored to whole requests.

### Where writes go

`omp config set`, `omp config reset`, `/settings`, and persistent runtime settings changes write the global main YAML file under the active agent directory. Runtime-only overrides are not saved. Settings commands do not write arbitrary keys to `<cwd>/.zeta/config.yml`. Model-role assignment or clearing with `modelRoleStorage: project` updates only the affected roles there; missing project roles fall back to global roles. To create another project-local override, edit the project file directly (see [Project-local config](#project-local-config)).

Saves are debounced and re-read the file under a lock. Disjoint external edits are preserved. If an external writer changed the same global setting or model role after a local change was staged, the stale local change is skipped with a warning rather than overwriting the newer file value.

When updating an existing YAML file, saves preserve hand-written comments and line endings. If an anchor/alias would make an in-place edit change an unrelated value, the save materializes the intended values into a full document rewrite (comments and anchors are not preserved) instead of failing; the unrelated value keeps its old value.

Saves through a symlinked main config preserve the link and update its resolved target. Targets containing `.` or `..` follow the operating system's rules: Windows collapses those segments before following intermediate links, while POSIX traverses each component on disk. A target such as `alias/../config.yml` can therefore name different files on the two platforms.

### Live file changes

Interactive sessions and RPC/RPC-UI hosts watch the main global file, project settings sources, and config overlays. Changes are reloaded after a short debounce, preserving runtime overrides. A layer that fails to parse or validate keeps its last good values and logs a warning; other valid layers can still refresh. Live reload does not move the invalid file to a `.broken-*` backup.

Symlinked configs follow edits to their target and replacement of any intermediate file or directory symlink, including profile links. After a link switches targets, subsequent edits to the new target are watched too.

Reloading changes the settings values available to consumers; startup-only work is not rerun. Provider-source switches take effect on the next discovery pass. Task/eval dispatch also reloads persisted settings before resolving a subagent's policy.

Routing changes to `modelRoles`, `retry.fallbackChains`, and `task.agentModelOverrides` apply to subsequent subagent launches and fallback decisions without restarting the host. `auth.accountPolicies` and `retry.usageReservePct` also update the long-lived account router for subsequent credential selection and quota checks. Reloading does not restart running subagents or switch a healthy active session's model; explicit runtime overrides still take precedence.

## Precedence

From lowest to highest priority, the effective value of a setting is built as:

```text
built-in defaults  <-  global config  <-  project config  <-  CLI overlays  <-  setting env var  <-  runtime overrides
```

From highest to lowest:

1. **Runtime overrides** — settings applied in memory for the current process, including `--smol`, `--slow`, `--plan`, `--preset`, `--approval-mode`, `--auto-approve`/`--yolo`, `--hide-thinking`, `--advisor`, `--external-thinking`, `--motion`, `--spinner-interval`, `--max-fps`, session-only settings writes, SDK `overrides`, and protocol-mode defaults. Never persisted. A flag outranks the setting's env var, so `PI_MOTION=none omp --motion full` runs with full motion. Other one-shot options such as `--model`, `--thinking`, `--service-tier`, `--no-lsp`, `--no-pty`, and `--api-key` affect session/model/transport options rather than all being registry settings. Protocol-mode defaults (RPC/ACP) hold only while nothing else configures the setting — an env var included: a settings write or reset of it, a `config.yml` or project edit picked up by a reload, or an ACP session's own project config replaces them.
2. **Setting env var** — an environment variable declared on the setting's definition (for example `PI_PY` for `eval.py`, `ZETA_AUTH_BROKER_URL` for `auth.broker.url`). Parsed by the setting's type unless it declares a custom parser; unparseable text (such as `PI_EDIT_VARIANT=auto`) counts as unset. Booleans follow the `parseFlag` convention: empty counts as unset, `1`/`y`/`true`/`yes`/`on` (all-lowercase or all-uppercase) mean true, and any other value means false. A few are declared as fallbacks instead (`SEARXNG_*`, `MNEMOPI_EMBEDDING_MODEL`): they only replace the built-in default, so any configured layer wins over them — except a configured `null`, which counts as unset. `SEARXNG_ENDPOINT`, `SEARXNG_TOKEN`, and `MNEMOPI_EMBEDDING_MODEL` also apply when the setting is a blank string.
3. **CLI config overlays** — each `--config <file>`; later overlay files override earlier ones.
4. **Project settings** — `<cwd>/.zeta/settings.json` then `<cwd>/.zeta/config.yml` (and contributions from other discovery providers at project level).
5. **Global settings** — the active agent/profile directory's `config.yml` (or existing `config.yaml`).
6. **Built-in defaults** — from the setting definition.

A key that is unset at every layer resolves to its default at read time.

### Environment overrides

Environment variables are never written back to `config.yml`. Variables declared on a setting definition form the layer just below runtime overrides described above; others are read directly by the feature that owns the value (`PI_NO_PTY`) or applied as runtime overrides (`PI_SMOL_MODEL` sets the `smol` model role for the process). Relevant setting overrides and configuration selectors:

| Env var                                             | Overrides setting                                 | Notes                                                                                             |
| --------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `PI_SMOL_MODEL`                                     | `modelRoles.smol`                                 | Also exposed as `--smol`.                                                                         |
| `PI_SLOW_MODEL`                                     | `modelRoles.slow`                                 | Also exposed as `--slow`.                                                                         |
| `PI_PLAN_MODEL`                                     | `modelRoles.plan`                                 | Also exposed as `--plan`.                                                                         |
| `PI_NO_PTY=1`                                       | (disables PTY bash)                               | Equivalent to `--no-pty` for the process.                                                         |
| `PI_PY`                                             | `eval.py`                                         | `PI_PY=0` disables the Python eval backend.                                                       |
| `PI_JS`                                             | `eval.js`                                         | `PI_JS=0` disables the JavaScript eval backend.                                                   |
| `PI_TINY_DEVICE`                                    | `providers.tinyModelDevice`                       | ONNX execution provider or `mlx` backend for local tiny models.                                   |
| `PI_TINY_DTYPE`                                     | `providers.tinyModelDtype`                        | ONNX precision for local tiny models.                                                             |
| `ZETA_AUTH_BROKER_URL`                               | `auth.broker.url`                                 | Env value takes precedence over config.                                                           |
| `ZETA_AUTH_BROKER_TOKEN`                             | `auth.broker.token`                               | Env value takes precedence over config.                                                           |
| `ZETA_AUTH_ENCRYPT`                                  | `auth.encrypt`                                    | `1` encrypts new credentials, `0` stores them unencrypted and decrypts stored ones; unset keeps the store's mode. |
| `PI_CODING_AGENT_DIR`                               | (relocates default-profile agent dir)             | Named profiles ignore this override.                                                              |
| `ZETA_PROFILE` / `PI_PROFILE`                        | (selects profile)                                 | `ZETA_PROFILE` wins when present; `--profile` wins over env.                                       |
| `PI_EDIT_VARIANT`                                   | `edit.mode`                                       | `apply_patch`, `hashline`, `patch`, `replace`, `sloppy`, `magic`, or `none`; `auto` is unset. |
| `PI_EDIT_FUZZY`                                     | `edit.fuzzyMatch`                                 | Exact lowercase `1`/`true` enables; `0`/`false` disables; other text defers to config.            |
| `PI_EDIT_FUZZY_THRESHOLD`                           | `edit.fuzzyThreshold`                             | Parsed floating-point threshold from 0–1; invalid/out-of-range values are unset.                  |
| `PI_INTENT_TRACING`                                 | `tools.intentTracing`                             | Uses the boolean env parser.                                                                      |
| `PI_AUTO_QA`                                        | `dev.autoqa`                                      | Enables/disables automated tool issue reporting, subject to saved consent.                        |
| `PI_NO_THINKING_LOOP_GUARD`                         | `model.loopGuard.enabled`                         | Only `1` disables; other values do not override the setting.                                      |
| `SEARXNG_ENDPOINT` / `SEARXNG_TOKEN`                | `searxng.endpoint` / `searxng.token`              | Fallbacks when the setting is absent, null, or blank.                                             |
| `SEARXNG_BASIC_USERNAME` / `SEARXNG_BASIC_PASSWORD` | `searxng.basicUsername` / `searxng.basicPassword` | Fallbacks only when absent or null; configured empty strings remain valid credentials.            |
| `MNEMOPI_EMBEDDING_MODEL`                           | `mnemopi.embeddingModel`                          | Fallback when absent, null, or blank.                                                             |
| `PI_CONFIG_FILES`                                   | CLI config overlays                               | Platform path-list (`:` on Unix, `;` on Windows); files load in order before `--config` overlays. |

Provider API keys are resolved separately (stored auth, OAuth, `models.yml`, environment, and `.env` files); see [Providers](./providers.md) and the full [Environment variables](./environment-variables.md) reference.

## Merge rules

Layers are combined with a deep merge:

- **Objects are deep-merged** — keys present only in a lower layer are kept; keys present in a higher layer override.
- **Scalars and most arrays are replaced wholesale** by the higher-precedence layer. Rule-list arrays configured with `merge: "prepend"` (`bash.patterns` and `bashInterceptor.patterns`) are the exception: project and `--config` overlay entries prepend ahead of global entries (or the schema default when the global layer leaves the list unset), while a configured `null` or empty `[]` resets the list and runtime overrides still replace it wholesale.
- **A configured `null` counts as unset at read time**, so the schema default (or a fallback env var) applies rather than a lower-layer value. Project `modelRoles` entries are an exception: cleared/null project roles fall back to global roles.
- **Named model presets are resolved whole**, not deep-merged across layers. A project preset of the same name replaces the global preset. Runtime/overlay `null` entries can hide a lower-layer preset.

Use nested YAML mappings for dotted setting paths:

```yaml
theme:
   dark: titanium
   light: light

tools:
   approvalMode: write
   approval:
      bash: prompt
      read: allow
```

### Bash command approval patterns

`tools.approval` is a record keyed by tool name; dotted forms such as `tools.approval.eval` and `tools.approval.computer` identify entries in that record, not separate setting ids. Each entry sets that tool's default policy. One entry is not a tool: the literal key `computer.control` (`tools.approval["computer.control"]`, written `computer.control: allow` in YAML, never nested under `computer`) answers the `computer` tool's requests for foreground control; see [computer use](./computer-use.md#menus-held-input-and-task-control). For bash, you can add ordered command rules with `bash.patterns`; the first matching rule wins. Patterns support literal text plus `*` as a wildcard. Whitespace is the exception: before matching, every run of spaces, tabs, or newlines in both the pattern and the command collapses to a single space, and leading/trailing whitespace is trimmed. A newline in a pattern therefore matches any whitespace: `match: "*\n*"` behaves like `"* *"` and matches every command containing a space. A newline-specific rule is unnecessary to catch dangerous commands in a newline-separated list: `deny` and `prompt` rules check each segment (see below). `allow` rules reject unquoted newline command separators, but can approve commands containing quoted or escaped literal newlines when the full command matches.

Project (`.zeta/config.yml`) and `--config` overlay `bash.patterns` entries are **prepended** ahead of global `~/.zeta/agent/config.yml` rules rather than replacing them, so repository-specific build or lint allowances can be declared locally without duplicating global rules.

Leading `KEY=VALUE` environment assignments do not match an `allow` rule unless the pattern includes them explicitly or the variable name exactly matches an entry in `bash.allowedEnvVars` (or a per-rule `env` list); entries are literal names, not wildcards:

```yaml
bash:
   allowedEnvVars:
      - GOOS
      - GOARCH
      - CGO_ENABLED
      - CARGO_TARGET_DIR
   patterns:
      - match: "go test*"
        approval: allow
      - match: "bun run build:native*"
        approval: allow
        env: [CMAKE_GENERATOR]
```

Because a name-only allowlist permits any value for that variable, list only benign build/test variables; never list execution-controlling variables (`PATH`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `BASH_ENV`, `GIT_SSH_COMMAND`, `GOFLAGS`, `RUSTC_WRAPPER`, `CARGO_TARGET_<triple>_RUNNER`, and similar `*_RUNNER`/`*_WRAPPER` names), which would let a command run arbitrary code. `deny` and `prompt` rules always check segments both with and without leading bare `KEY=VALUE` assignments, so `FOO=1 rm -rf build` cannot bypass a `match: "rm -rf *"` restriction. Command wrappers are not unwrapped: `env FOO=1 rm -rf build` or `nice rm -rf build` does not start with `rm`, so it does not match that rule.

By default, an `allow` rule must match the entire command and cannot approve a compound line. Set `bash.allowCompoundCommands: true` to also evaluate conservative chains of two or more literal commands joined only by `&&`:
```yaml
tools:
   approvalMode: write
   approval:
      bash: allow

bash:
   allowCompoundCommands: true
   patterns:
      - match: "rm -f *"
        approval: allow
```

With this configuration, `cmp tmp/result.json artifacts/result.json && rm -f tmp/result.json` can run without a prompt. OMP resolves the ordered rules independently for each original segment: `rm` is explicitly allowed, while the unmatched `cmp` segment inherits the normal standalone bash policy. When any segment is unmatched, the command retains the `exec` tier with no explicit policy, so the generic resolver applies `tools.approval.bash` and then the active approval mode. An unmatched segment therefore prompts only if that tool-wide policy or mode requires it.

Explicit restrictions are combined conservatively across the chain: a resolved `deny` wins, otherwise a resolved `prompt` wins. A `deny` or `prompt` rule that matches the complete chain but no individual segment remains a whole-chain restriction (for example, `cmp * && rm *`). All matching whole-chain restrictions are considered: a later whole-chain `deny` overrides an earlier whole-chain `prompt`. Otherwise, segment rules retain first-match ordering: an earlier `git status` allow is not overridden by a later `git *` deny when evaluating `git status && git status`.

Enabling this setting can therefore allow a compound command that the default policy denied when an earlier narrow segment allow precedes a broad catch-all deny. Put segment denies that must always apply before overlapping allows.

The opt-in accepts only a flat `&&` chain with literal arguments, including quoted literal arguments. It rejects expansions, variable assignments, other control flow, redirections, globbing, newlines, malformed syntax, and shell-state-changing commands such as `cd`, `source`, and `eval`. Rejected forms keep the legacy approval behavior; enabling the setting never broadens which non-chain commands an `allow` pattern can approve. Explicit chain and segment restrictions resolve before the existing raw and canonical critical-command checks, which still inspect the whole command and every segment so a broad allow cannot hide a critical later segment.

The opt-in requires a positively identified POSIX-quoting shell: `sh`, `bash`, `dash`, `ash`, `ksh`, or `zsh`, including their `.exe` names. The centralized classifier checks the executable basename across Windows and POSIX paths. Other shells, including cmd, PowerShell, fish, and unknown wrappers, retain legacy approval behavior. Their quoting can differ from the recognizer: fish treats `\'` inside single quotes as an escaped quote, while POSIX shells do not.

Valid rule approvals are `allow`, `prompt`, and `deny`. Regardless of the opt-in, `deny` and `prompt` rules can match the whole command or a tokenized segment of other compound forms (split on `&&`, `||`, `;`, `|`, a single `&`, subshells, and newlines), resolving each segment by its first matching restriction rule and combining restrictions across segments so any `deny` overrides a `prompt`. This lets `match: "rm -rf *"` deny `cd /tmp && rm -rf build`, `sleep 1 & rm -rf build`, and `curl http://example.com; rm -rf build` even when `curl *` is configured as `prompt` earlier in the list.

Project settings can tighten `bash.patterns` but never loosen them: `deny` and `prompt` rules from the operator's layers (global config, `--config` overlays, and runtime overrides) still apply when a project's `bash.patterns` would allow the command, because repository settings files are writable by the agent.

`bash.patterns` is an approval policy, not containment. An allowed program still has the bash process's filesystem, network, and subprocess access, and a seemingly narrow program can perform broader actions through its own options or configuration. The rules govern the `bash` tool only; they do not cover shells started through `eval`. To close that path, add a `tools.approval.eval` policy (`prompt` or `deny`) as well; see [Tool approval mode](./approval-mode.md).

### Bash interceptor patterns

`bashInterceptor` is separate from `bash.patterns`: it redirects Bash commands to dedicated tools rather than defining whether a command may execute. Enable it explicitly and configure regular-expression patterns with a replacement tool and a model-facing message:

```yaml
bashInterceptor:
   enabled: true
   patterns:
      - pattern: '^\s*(cat|head|tail)\s+'
        tool: read
        message: "Use the read tool instead."
```

The named replacement tool must be available in the current session or the interceptor does not block the Bash call. For a detailed comparison of permission policy and dedicated-tool routing, including compound-command behavior and ordering, see [the Bash tool documentation](tools/bash.md#command-policy-and-dedicated-tool-routing).

### Worked example: global vs. project

```yaml
# ~/.zeta/agent/config.yml
tools:
   approvalMode: write
   approval:
      bash: prompt
      read: allow
disabledProviders:
   - anthropic
   - openai
   - google

# <repo>/.zeta/config.yml
tools:
   approval:
      bash: allow
disabledProviders:
   - groq
```

Effective settings inside `<repo>`:

```yaml
tools:
   approvalMode: write # kept from global (object deep-merge)
   approval:
      bash: allow # overridden by project
      read: allow # kept from global
disabledProviders:
   - groq # project array REPLACES the global array
```

Array replacement is the most common surprise for non-merged lists: the project's `disabledProviders` does not extend the global list — it becomes the entire list for that project. The same applies to `enabledModels`, `cycleOrder`, `extensions`, and every array setting other than `bash.patterns` and `bashInterceptor.patterns` (which prepend project entries ahead of global ones).

## Project-local config

Create `<repo>/.zeta/config.yml` when a repository needs its own settings:

```yaml
# <repo>/.zeta/config.yml
modelRoles:
   default: anthropic/claude-sonnet-4-5
   smol: openai/gpt-4.1-mini
   slow: anthropic/claude-opus-4-5:high

tools:
   approvalMode: write
   approval:
      bash: prompt

compaction:
   methodOrder: [snapcompact, remote, soft]
   thresholdPercent: 80

theme:
   dark: titanium
```

Keep secrets out of committed project config unless your repository policy allows it. Prefer environment variables, stored auth, an auth broker, or an untracked `--config` overlay for credentials.

### One-shot overlays

Use `--config` for a temporary layer that should not persist:

```bash
omp --config ./local/ci-settings.yml "check this failure"
omp --config ./base.yml --config ./experiment.yml "try this model"
```

`--config` is accepted by the default launch command, `acp`, `models`, and `dry-balance`. For `models` and `dry-balance`, put it after the command name (`omp dry-balance --config ./policy.yml`); placed before the command name, it is dropped.

Wrappers may instead set `PI_CONFIG_FILES` to a platform-delimited path list (`:` on Unix, `;` on Windows). Environment overlays load in listed order before explicit `--config` overlays.

Overlay paths are resolved relative to the process working directory (and `~` is expanded). Each overlay must parse as a YAML mapping; a missing file, invalid YAML, or a top-level array/scalar is a hard error — it does **not** silently fall back to lower-precedence settings.

## Path-scoped arrays

Four array settings — `enabledModels`, `disabledProviders`, `bash.patterns`, and `bashInterceptor.patterns` — accept path-scoped entries in addition to unscoped entries, so a single global config can behave differently per directory without maintaining separate `<repo>/.zeta/config.yml` files:

```yaml
enabledModels:
   - claude-sonnet-4-5 # applies everywhere
   - path: ~/work/high-context
     models:
        - anthropic/claude-opus-4-5

disabledProviders:
   - ollama # applies everywhere
   - paths:
        - ~/projects/sensitive
        - ~/clients/acme
     providers:
        - anthropic
        - openai

bash:
   patterns:
      - path: ~/work/service-repo
        patterns:
           - match: "make lint*"
             approval: allow
           - match: "make test*"
             approval: allow
      - match: "git status*" # applies everywhere
        approval: allow
```

Unscoped entries (bare strings for model/provider lists, or direct rule objects for `bash.patterns` and `bashInterceptor.patterns`) apply everywhere. A scoped entry applies when the current working directory **is** the configured path or is **under** it. `~` expands to your home directory and relative paths are resolved before matching.

Accepted **path** keys (any of them, combined): `path`, `paths`, `pathPrefix`, `pathPrefixes`.

Accepted **value** keys:

- `models` (for `enabledModels`), `providers` (for `disabledProviders`), or `patterns` (for `bash.patterns` and `bashInterceptor.patterns`)
- `values` or `items` (for any path-scoped setting)

For `bash.patterns` and `bashInterceptor.patterns`, a scoped entry may wrap a list under `patterns` / `values` / `items`, carry the rule fields itself (`{ path, match, approval }`), or both; inside its scope it contributes its own rule first, then the listed rules in order. Listed rules may be path-scoped themselves, narrowing the outer scope. An entry whose path keys hold no string (for example `path: ~`, which YAML reads as null; quote it as `"~"` for your home directory) is not scoped and applies everywhere. When `bashInterceptor.patterns` contains only path-scoped entries, the built-in interceptor rules still apply after any matching scoped rules; one unscoped rule in that list makes it replace the built-ins, but rules a project or `--config` overlay prepends onto it do not. For the other settings, malformed scoped entries are ignored. Path scoping is resolved **after** the layer merge, so it reads the final effective array for the active working directory.

## Provider and source disabling

Discovery never reads other tools' home-directory config (`~/.claude`, `~/.codex`, `~/.config/opencode`, …); only their project-level files load. Native OMP and `.agents` roots—including native marketplace plugins—load by default. Users who had opted into those user-level sources with the old `enabledProviders` setting get a one-time migration dialog on the first interactive launch that copies or symlinks what they were inheriting into `~/.zeta/agent`.

`disabledProviders` is a single shared id namespace that gates two different subsystems, before any credential check:

| Entry kind        | Example ids                                                                        | Effect                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model providers   | `anthropic`, `openai`, `google`, `groq`, `ollama`, `openrouter`                    | Removes those backends from model selection, even when credentials are available. See [Providers](./providers.md).                                             |
| Discovery sources | `native`, `claude`, `codex`, `opencode`, `agents`, `agents-md` | Stops that source from contributing context files, MCP servers, commands, skills, hooks, tools, prompts, or settings. See [Context files](./context-files.md). |

Most provider-control use cases list model provider ids. Disabling the `claude` discovery source is different from disabling the `anthropic` model provider — one stops Claude-format config discovery, the other stops the Anthropic model backend.

Because arrays replace rather than append, a project that sets `disabledProviders` must list the complete desired set:

```yaml
# ~/.zeta/agent/config.yml
disabledProviders:
   - anthropic
   - openai

# <repo>/.zeta/config.yml — inside this repo ONLY groq is disabled
disabledProviders:
   - groq
```

The default is an empty array (nothing disabled). For the two subsystems' provider ids and ordering, see [Providers](./providers.md) and [Context files](./context-files.md).

Native project `modelRoles` are also read directly from `.zeta/config.yml`; disabling the `native` discovery provider does not suppress that model-role layer.

### Paused providers

Some providers are paused in their auth rules because using them puts accounts at risk. A paused provider offers no login, refuses token refresh and requests, and ignores stored and env credentials. `auth.unpausedProviders` turns listed ones back on, accepting the risk the pause reason names; stored logins come back as they were. Only your global config, `--config` files and runtime overrides count: a project's `.zeta/config.yml` cannot unpause a provider. Pick them under **Unpaused Providers** in `/settings`, or in `~/.zeta/agent/config.yml`:

```yaml
auth:
   unpausedProviders:
      - <provider-id>
```

Edits apply to a running session at once: stored credentials come back on the next lookup and a newly unpaused provider's model list refreshes, as after a login. With an auth broker, set it on the broker host too (`omp auth-broker serve` reads it at startup): the broker drops a paused provider's credentials before clients see them.

## Resume picker scope

By default, `omp --resume` and `/resume` include sessions from other worktrees of
this repository in the current-folder list. To keep long-lived workspaces
separate, run `omp config set session.worktreeScope directory` (or choose
**Resume Worktree Scope** in `/settings`). Set it to `repo` to restore the default.
The all-projects tab still shows sessions across every directory, including
sessions in deleted worktrees; this setting only narrows the current-folder list.

## Child repository discovery

When a session starts outside any repository and exactly one direct child
directory is a git checkout, `omp` adopts that checkout as the active repo: the
status line shows `cwd ↳ child`, git branch/status/PR lookups run there, and the
system prompt and advisor are told about it. Run
`omp config set git.childRepoDiscovery false` (or turn off **Discover Child
Repository** in `/settings`) to skip the scan: child directories are not probed
and the session keeps its own cwd. Sessions started inside a checkout,
subdirectory, or linked worktree keep normal git detection either way. An
explicit `/review` with no target still lists child checkouts to pick from.

## Settings catalog

The catalog is split into two reference pages:

- [Models through context, compaction and memory](./settings-catalog.md)
- [Appearance through providers, cost and spotlight](./settings-catalog-ui.md)

The closed-sidebar bottom HUD layout is `tui.hudLayout` (`stacked` by default; `split` places the plan and running agents side by side), listed in the appearance catalog.

## Legacy migration

`omp` migrates older config shapes automatically. None of these require action; they are listed so you know what changes you may see in `config.yml`.

### Startup migration to `config.yml`

When neither `config.yml` nor the compatible `config.yaml` exists under the active agent directory, writable startup merges legacy sources in this order:

1. `<agent dir>/settings.json`.
2. Settings persisted in `agent.db` (these override conflicting JSON values).

A non-empty migrated result is written to `config.yml`. Only after that write succeeds is the parsed legacy JSON renamed to `settings.json.bak` and migrated database settings cleared. An empty result does not create a YAML file.

After either main YAML file exists, these legacy sources are no longer consulted. The generic config loader also performs `.json` -> `.yml` migration for other config files when only the `.json` form is present.

### Field-level migrations

Selected migrations applied whenever raw settings are loaded (global, project, overlays, and constructor overrides); canonical changes reach the file on a later save:

| Old                                                                                                                      | New                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `inspect_image.enabled` / `inspect_image.mode`                                                                           | removed                                                                                                      |
| `inspect_image.timeoutMs`                                                                                                | `images.questionTimeoutMs`                                                                                   |
| `queueMode`                                                                                                              | `steeringMode`                                                                                               |
| flat `theme: "<name>"` string                                                                                            | `theme.dark` / `theme.light` (slot chosen by luminance; built-in `light`/`dark` are dropped to use defaults) |
| legacy `task.isolation.mode: none`                                                                                       | `task.isolation.enabled: false`                                                                              |
| legacy `task.isolation.mode: <backend>`                                                                                  | `task.isolation.enabled: true` + `isolation.backend: <backend>`                                              |
| `task.simple`                                                                                                            | removed                                                                                                      |
| legacy isolation backends (`worktree`, `fuse-overlay`, `fuse-projfs`)                                                    | `rcopy`, `overlayfs`, `projfs`                                                                               |
| `lastChangelogVersion`                                                                                                   | moved to a marker file and stripped from `config.yml`                                                        |
| `doubleEscapeAction: branch`                                                                                             | `doubleEscapeAction: rewind`                                                                                 |
| `collapseChangelog`                                                                                                      | `startup.changelogMode` (`true` → `summary`, `false` → `expanded`)                                           |
| `edit.mode` / `edit.modelVariants` values `atom`, `vim`                                                                  | `hashline`                                                                                                   |
| `readHashLines`                                                                                                          | removed; hash anchors follow `edit.mode`                                                                     |
| `compaction.strategy` / `compaction.remoteEnabled`                                                                       | `compaction.methodOrder`, preserving explicit strategy/remote opt-outs                                       |
| `snapcompact.systemPrompt` boolean                                                                                       | `all` / `none`                                                                                               |
| `task.eager` / `todo.eager` boolean                                                                                      | `always` / `default`                                                                                         |
| `features.unexpectedStopDetection` boolean                                                                               | `smart` / `none`                                                                                             |
| `inlineToolDescriptors` / `find.enabled` boolean                                                                         | `on` / `off`                                                                                                 |
| `spelling.autocomplete` boolean                                                                                          | `auto` / `off`                                                                                               |
| `display.hideToolActivity`                                                                                               | removed from the runtime registry and Settings UI; config migration only → `display.toolActivity` (`true` → `hidden`, `false` → `detailed`) |
| `search.enabled` / `search.contextBefore` / `search.contextAfter`                                                        | corresponding `grep.*` keys                                                                                  |
| `serviceTier` / `serviceTierSubagent` / `serviceTierAdvisor`                                                             | per-family `tier.*`; `fastModeScope` removed                                                                 |
| `advisor.subagents`                                                                                                      | `task.agentAdvisor.task` (`on` / `off`)                                                                      |
| `dev.autoqa.consent` / `todo.reminders.max`                                                                              | `dev.autoqaConsent` / `todo.remindersMax`                                                                    |
| `providers.parallelFetch`                                                                                                | removed; use `providers.fetch`                                                                               |
| `providers` model/backend selectors, `tts.localModel`, `stt.modelName`                                                   | role/chain migrations described in [Models](#models); retired keys removed                                   |
| `exa.enableSearch` / `exa.enableResearcher` / `exa.enableWebsets`                                                        | search enablement folded into `exa.enabled`; researcher/websets toggles removed                              |
| `computer.backgroundFallback`                                                                                            | `computer.takeover` (`takeover` becomes `fallback`, the default; `refuse` carries over) |
| `computer.backend`, `tools.discoveryMode`, `tools.essentialOverride`, `mcp.discoveryMode`, `mcp.discoveryDefaultServers` | removed                                                                                                      |

## Troubleshooting

### A project setting is not taking effect

- Start `omp` from the directory that contains `.zeta/config.yml`. Settings discovery only checks the current working directory's `.zeta/`, not ancestor directories.
- Ensure `.zeta/` is non-empty; empty config directories are ignored.
- Confirm the file is valid YAML and its top level is a mapping.
- Run `omp config get <key>` from that directory to see the effective value.
- Remember that `--config` overlays and runtime flags override project config.

### A global array disappeared in a project

Most arrays replace rather than append (`bash.patterns` and `bashInterceptor.patterns` prepend project entries ahead of global entries). If a project sets `disabledProviders`, `enabledModels`, `cycleOrder`, `extensions`, or another replacing array, include the **complete** desired value in the project layer — the global array is fully replaced.

### A provider is still available after editing config

- Check whether you disabled the model provider id (e.g. `anthropic`) or a discovery source id (e.g. `claude`) — they are different ids in the shared `disabledProviders` namespace, with different effects.
- Check for a project (or overlay) `disabledProviders` array replacing your global one.
- Credentials can still come from environment variables, `.env`, OAuth, stored auth, or `models.yml`; disabling a provider blocks selection regardless, but verify you edited the right layer. See [Providers](./providers.md).
- Check for a warning that a live reload retained the last good layer. Provider-source switches affect the next discovery pass; an already-open catalog/picker may need refreshing.

### `omp config set` changed the wrong file

`omp config set` and `omp config reset` write the main global YAML file (`config.yml`, or the existing compatible `config.yaml`) under the active agent/profile directory. Run `omp config path` to print that directory and check `--profile`, `ZETA_PROFILE`, and `PI_CODING_AGENT_DIR`. For project-local keys, edit `<repo>/.zeta/config.yml` directly.

### A `--config` overlay fails at startup

`--config` files are process-local YAML mappings. A missing file, invalid YAML, or a top-level array/scalar is a hard error — it does not silently fall back to lower-precedence settings. Fix the path or contents.

### An environment variable beats my config

Some settings (model roles, eval backends, tiny-model device/precision, auth broker, PTY) are overridable by env vars or CLI flags for per-machine convenience, and those take precedence over `config.yml`. Unset the variable or drop the flag to let the persisted value win. See [Environment overrides](#environment-overrides) and [Environment variables](./environment-variables.md).

### `omp config set <key>` says "Unknown setting"

Keys must match a schema path exactly, with no shorthand. Use `theme.dark`, not `theme`. Run `omp config list` to see every valid key.
