# Answer artifacts (`answer://`)

`answer://` stores full-answer deliverables as workspace files under
`<workspace>/.zeta/answer/<slug>.{html,md}`. It never writes to `~/.zeta` or the
session's `local://` artifact root, so answers survive with the repository and
stay distinguishable from session scratch.

## Formats and URL grammar

- `answer://<slug>.html` — preferred rich HTML answer in Terminal. Before writing
  any `.html` answer the agent **must** read `skill://html-report` and follow its
  report and validation rules.
- `answer://<slug>.md` — concise Markdown answers; completed `/btw` turns are
  persisted this way automatically.
- `<slug>` is a lowercase kebab-case basename (`[a-z0-9][a-z0-9-]{0,63}`) with
  one path segment only. Subdirectories, `..`, percent-encoded separators, and
  other extensions are rejected. Writes replace the whole file atomically
  (temporary sibling + rename).
- Bare `answer://` lists saved artifacts. Reading, `locate`, glob/search, and
  `answer://` completion work on the saved workspace files.

Writes use workspace scope and write approval; subagents cannot write answer
artifacts (they report through their result). Plan mode blocks workspace writes
as usual.

## Safety limits

- HTML uses the same offline-safe gate and strict CSP as `present` and
  `docs/tools/present.md`: inline CSS/SVG only, no `<script>`, frames, objects,
  forms, `foreignObject`, inline event handlers, external resources, remote CSS,
  or non-anchor links. `data:image/*` inline media and same-document anchors are
  allowed. The CSP meta (`default-src 'none'; img-src data:; style-src
  'unsafe-inline'; …`) is injected on every write. Maximum 2 MiB.
- Markdown must be non-empty UTF-8 text, maximum 1 MiB.
- Containment is checked with real paths; symlinks cannot escape the workspace
  `.zeta/answer/` directory.

## Host / TUI contract

`packages/coding-agent/src/answer/answer-artifact.ts` exports:

```ts
type AnswerArtifactFormat = "html" | "markdown";
type AnswerArtifactSource = "agent" | "btw";

interface AnswerArtifact {
  url: string;        // answer://<slug>.html|md
  path: string;       // absolute real workspace path under .zeta/answer
  format: AnswerArtifactFormat;
  title?: string;
  question?: string;
  source: AnswerArtifactSource;
  createdAt: number;  // epoch ms
  size: number;       // UTF-8 bytes of the final written content
  csp?: string;       // strict CSP for html artifacts
}

interface AnswerArtifactEvent {
  type: "answer_artifact";
  artifact: AnswerArtifact;
}
type AnswerArtifactHook = (event: AnswerArtifactEvent) => void;

function answerArtifactsFromToolDetails(details: unknown): AnswerArtifact[];
```

Tool results carry metadata for automatic opening:

- direct `write` to `answer://…` → `details.answer` (plus `details.resolvedPath`);
- `bash` redirect (`> answer://…`) → `details.answers`;
- `eval` bridged `tool.write` or `sh` redirect (`> answer://…`) → `details.answers`.

Each progress frame repeats the artifacts seen so far, so a host can open the
artifact once and dedupe by `url` or `path`.

## BTW persistence

Completed `/btw` turns persist a Markdown answer artifact in the current
session workspace (never the session artifact directory). The filename is
deterministic per topic and zero-based turn (`btw-<topic-slug>-<hash>.md`, with
`-<turn>` for follow-ups), so retries, history rebuilds, and resumed topics
overwrite in place rather than creating duplicates, while each follow-up keeps
its own artifact. No tools are executed and `/btw` remains a single side turn.

The TUI `BtwController`, RPC `RpcBtwController`, and pages-host `PagesBtwService`
expose an optional `onAnswerArtifact` hook receiving the same
`AnswerArtifactEvent`; the TUI controller also emits it on the session event
bus as channel `answer_artifact` when one is attached.

`out://` remains the ephemeral mid-turn prose reply channel; use `answer://` for
the full answer deliverable.

## Related

- [`html-report` skill](../skills/official/html-report/SKILL.md)
- [`present` tool](tools/present.md)
- [`write` tool](tools/write.md)
- [Rich Markdown and media replies](rich-markdown.md)
