`answer://` writes workspace answer artifacts under `<workspace>/.zeta/answer/` (never `~/.zeta` or the session `local://` root):
- `answer://<slug>.html`: preferred rich full answer in Terminal; before writing it you MUST read `skill://html-report` and follow its report/validation rules. Self-contained inline CSS/SVG only, no scripts/forms/frames/foreignObject/external resources/non-anchor links, ≤2 MiB; the strict offline CSP is injected.
- `answer://<slug>.md`: concise Markdown answers and completed `/btw` turns, ≤1 MiB.
- Basenames are lowercase kebab-case (`[a-z0-9][a-z0-9-]*`), one path segment only, no traversal. Writes replace the whole file atomically.
- Bare `answer://` lists saved artifacts; read/locate/glob/search work on saved files; `answer://` names autocomplete.
- Subagents cannot write answer artifacts (report through your result instead). Writes use workspace scope and write approval.
