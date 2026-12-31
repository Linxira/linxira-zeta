# Stats dashboard

`zetacode stats` (and `zetacode serve`) runs the local observability dashboard for
session usage, cost, tools, projects, and conversation quality. It reads the
active profile's session transcripts, stores derived data in that profile's
SQLite stats database, and serves a local browser UI; the interface is translated
(English / Simplified Chinese) with an **EN ⇄ 中文** switch in the top-right
corner, remembered by the browser. Numbers and dates follow the selected locale.

The package README is [`packages/stats/README.md`](../packages/stats/README.md);
the CLI flags below are the authoritative root-docs contract.

## Start the dashboard

```sh
zetacode stats                          # dashboard + browser (or Tern block)
zetacode stats --port 8080 --host 127.0.0.1
zetacode stats --summary                # sync + one-shot console summary
zetacode stats --json                   # sync + machine-readable JSON
```

| Flag | Behavior |
| --- | --- |
| `--port`, `-p <port>` | Dashboard port (default `43147`). Reuses a compatible Zeta dashboard already on that port; when another program holds it, binds an ephemeral free port. |
| `--host <host>` | Bind address (default `127.0.0.1`). Loopback and local host names only unless allowed by `ZETA_STATS_ALLOWED_HOSTS`. |
| `--summary`, `-s` | Ingest pending transcripts, rebuild rollups, print the console summary, and exit. |
| `--json`, `-j` | Ingest and rebuild rollups, print the dashboard JSON object, and exit. |

- **Interactive launch.** `zetacode stats` starts or reuses the dashboard and opens
  it in the system browser. Inside a Tern pane it opens in place of that pane
  with a Close control; closing the block (or its Close / Esc / Ctrl+C when
  nothing is selected) stops the dashboard. `/stats` inside zeta opens the
  dashboard in a browser block beside the agent pane.
- **Page target.** Stats is a first-class page target: `/pages stats` and
  `zetacode pages open stats` open the same-origin `/stats/` dashboard, and
  `/trace` adds the session's `#/traces` route. They resolve the host that owns
  the current profile (an attached TUI uses its own backend) and report the host
  as unavailable instead of guessing a port or starting a second dashboard.
  Terminal `page.open stats` opens the same URL in a web block.
- **One shared owner.** When a live `zetacode serve` is running, `zetacode stats`
  and the standalone page host reuse its published `statsUrl` instead of starting
  another writer. `StatsLive` also holds a per-database single-writer lease, so
  reusing a dashboard never starts a second ingest process; narrow ranges such
  as `24h` read exact raw rows while an unrelated historical rollup backlog is
  still dirty (ADR-0237).
- **`zetacode serve` integration.** `zetacode serve` hosts the same dashboard on
  its stats port; see [zeta-server.md](./zeta-server.md) for the serve ports and
  `--stats-port` / `--stats-only` options.
- **Standalone package CLI.** `zeta-stats` serves the same dashboard without the
  agent host; its summary mode uses `--sync` and it does not automatically open a
  browser. It does not supply a judge model to the Frustration page.
- **Host allowlist.** The dashboard answers to its `--host` name, IP addresses,
  `localhost`, single-label names, and `.localhost`, `.local`, `.internal`,
  `.home.arpa`, `.lan`, `.home`, `.corp`, `.localdomain`, and Tailscale `.ts.net`
  names. Other host names (for example a reverse proxy or tunnel domain) are
  refused unless listed in `ZETA_STATS_ALLOWED_HOSTS`; a `*.` entry allows that
  domain's subdomains.

## Data and storage

- **Source:** the active profile's session directory, recursively, including
  nested subagent transcripts. Default is `~/.zeta/agent/sessions/`; named
  profiles and initialized XDG data roots change the shared directory.
- **Database:** the profile's `stats.db` (default `~/.zeta/stats.db`) in SQLite.
  Aggregates are rolled up into hourly buckets so range queries stay fast.
- **Synchronization:** bounded batches read file metadata and saved cursors,
  overlap transcript reads, and commit statistics and cursors atomically.
  Unchanged files are skipped; interrupted batches are retried without
  double-counting. Full reconciliation repairs missing or stale records and
  modified transcripts. Temporarily unreadable transcripts are retried on the
  next sync even if size and mtime are unchanged.
- **Privacy:** ingestion and the dashboard are local. The optional Frustration
  judge sends exact user-message prose (code blocks and markup removed) to the
  model configured for the `judge` role when you explicitly start a run; no
  session data leaves the machine otherwise.

Metrics include tokens, cache hit rate and savings, API-equivalent cost,
latency/TTFT, error rate, conventional request/usage breakdowns, tool approval
outcomes, gain, Spotlight shaping results, and the Frustration page. Session
logs are the source of truth; deleting the stats database causes the next
launch to re-index them.

## Pages

The dashboard has pages for Overview, Models, Providers, Costs, Requests,
Errors, Traces, Tools, Frustration, Projects, Tracking, Gain, and Spotlight.
`1`–`8` choose the time range and `g` followed by a letter jumps to a page.
Each page revalidates when the live data version changes, so there is no
manual refresh button. Tracking (`#/tracking`) is documented in
[zeta-tracking.md](./zeta-tracking.md); Spotlight presents the shaping
experiment metrics served by `/api/stats/spotlight` (see
[settings.md](./settings-catalog-ui.md#spotlight-experiment)).

### Cost estimates and unpriced usage

Costs and Providers price usage from the catalog and prefer server-reported
amounts. A request whose model has no rate card is **unpriced**, not free: a
custom-provider model whose `models.yml` entry omits `cost` and whose id matches
no bundled reference row, or subscription usage such as `xai-oauth`. Unpriced
requests are excluded from the estimate (an estimate of `N/A` means every
request in the range is unpriced) and counted on the Costs page.

To price a custom model, set `cost` (`input`/`output`/`cacheRead`/`cacheWrite`)
in its `models.yml` entry, or use an id that resolves to a bundled model's
reference row; see
[models.md](./models.md#usage-costs-and-time-based-pricing).

## Frustration page

The Frustration page reports two independent views:

### User-side annoyance and prompt quality

- **User messages** counted here have non-empty free-form prose. Ingestion reads
  the canonical user-prompt contract shared with the `history://`/`session://`
  transcript readers (`@linxiraos/pi-ai`: `isUserAuthoredPrompt`,
  `userPromptText`), so a multi-block prompt joins its text blocks with a
  newline exactly as the transcript shows it. Messages marked `synthetic`,
  messages attributed to `agent`, and slash-command or prompt-template
  expansions marked with `promptOrigin` are excluded; the history reader still
  shows them, because a transcript records what happened. Locally executed
  slash commands and shell/Python cells are stored as `command` rows in prompt
  history and are not counted as user prose; see
  [session.md](./session.md#related-but-distinct-prompt-history-storage).
  Prompts copied into a compaction-continuation segment or a fork are owned by
  the transcript that stored them first, so one user message counts once.

- **Annoyance** is classified from the user's tone. Without judge verdicts the
  page uses bounded regex lexicons and labels the rates as fallback. In
  `zetacode stats`, **Classify with judge** uses the configured `judge` role
  (telemetry purpose `stats_frustration`) to classify unjudged prose, shows a
  cost estimate before starting, and can be cancelled mid-run. The judge also
  handles Chinese and unpunctuated voice-transcribed text; prose in scripts no
  lexicon covers is reported as **unscored**, never counted as calm.

- **Prompt quality** is scored by the same judge request across five
  dimensions, each 0–3:
  - **Clear goal** — the requested outcome and scope are explicit.
  - **Context** — relevant files, symptoms, prior attempts, or background.
  - **Constraints** — scope limits, compatibility requirements, non-goals.
  - **Verifiable** — a checkable definition of done.
  - **Actionable** — a concrete next step is unambiguous.

  The **Text quality** summary is the mean of the five dimensions (0–3; higher
  is clearer and more actionable); the **Prompt quality radar** shows the same
  five means per selected range and the model-version table has a **Quality**
  column. Next to the mean the page reports how much it covers (judged messages
  out of all messages with prose) and a 95% confidence band over the judged
  sample; the API carries the same numbers as `promptQuality`. Verdicts are
  cached per prose text, so unchanged prompts never pay twice.

  Prompt quality is also split by the prompt's role in its conversation:
  **first intent** (the first free-form prompt of a conversation),
  **corrections** (a follow-up with corrective signals — negation, repetition,
  or blame), and **other follow-ups**. The judge sees only the message text, so
  a short correction is scored on what it adds and read apart from first
  intents instead of dragging their mean down. A continuation segment holds
  only the post-compaction tail, so its first prompt is a follow-up.

  Two versions are pinned into the numbers. The **judge rubric version**
  (`JUDGE_RUBRIC_VERSION`, guarded by a fingerprint of the bundled question
  file) is stored on every verdict: changing the questions or their level
  meanings bumps it, a verdict from another rubric stays cached but stops
  counting, and the next judge run rescores exactly that prose. The **user
  prompt schema version** (`USER_PROMPT_SCHEMA_VERSION`) is stamped on every
  ingested row; a change to the extraction/filter re-derives rows in the next
  full sync, and only prompts whose prose actually changed lose their cached
  verdict. A cached verdict from before the quality dimensions existed stays
  pending until the next manual judge run re-classifies it with all five
  dimensions.

- **Emotional stability (self-check)** is `100 − annoyed rate`, a rough share of
  messages that do not sound annoyed. It is explicitly a self-check indicator,
  not a primary score or a target to keep high. The page adds a rest reminder
  when recent annoyance or anger is elevated (annoyed share at least 25% or
  angry share at least 8%).

### Model-side AI breakdown

The **AI breakdown** section is lexicon-only and needs no judge run. It analyzes
assistant turns (capped at 4,000 characters after stripping code fences and
markup) per model version for self-blame, restatement, hedged fallbacks,
rambling, and tool-failure spirals. Languages without a lexicon are reported as
unscored rather than calm.

## Report snapshots

`GET /api/stats/report?period=daily|weekly|monthly[&at=<ms>]` returns a **report
snapshot**: one local calendar period's usage, models, projects, tools and
prompt-quality aggregates, plus a Markdown render of the same numbers.

- **Zero-token.** The snapshot is built from rows already in `stats.db` through
  the same read models the dashboard uses, then filled into fixed templates. No
  model is called, no transcript is re-read, and nothing is written.
- **Periods** are half-open `[start, end)` local windows: a day is `00:00` to the
  next `00:00`, a week starts Monday, a month starts on the 1st. `at` picks the
  period containing that instant (default: now), so a past period can be rebuilt
  from the same rows the dashboard would show for it.
- **Shape** (`schemaVersion: 1`): `id` (`daily:2026-12-31`), `period`
  (`kind`/`start`/`end`/`label`), `generatedAt`, `visibility: "private"`,
  `source: "local-stats-db"`, `totals` (requests, errors, tokens, cache rate,
  API-equivalent cost, unpriced requests), the busiest five `models`, `projects`
  and `tools` with their counts, `promptQuality` (messages, judged, mean and the
  five dimension means, `null` until judged), and `markdown`.
- **Private.** A snapshot is built from the active profile's own database and is
  always `visibility: "private"`. Personal reports never report upward; the
  cooperation/leader layer that would share bounded aggregates is a separate
  data plane and does not consume this artifact.

## API endpoints

The local server exposes JSON endpoints on the same loopback origin. Main
routes include:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/stats` | Combined overview and breakdowns |
| `GET /api/stats/overview`, `/models`, `/model-dashboard`, `/providers`, `/provider-windows`, `/folders`, `/timeseries`, `/tools`, `/errors`, `/recent`, `/costs`, `/gain`, `/spotlight` | Page data and drill-downs |
| `GET /api/stats/frustration` | User-side frustration, prompt quality, stability, and model-side breakdown |
| `GET /api/stats/report` | Private personal report snapshot for one day, week, or month (template render, no model call) |
| `GET /api/frustration/estimate`, `POST /api/frustration/judge`, `POST /api/frustration/cancel` | Judge cost estimate, manual run, and cancellation |
| `GET /api/sessions`, `/api/session/trace`, `/api/session/entry` | Session list, trace spans, and transcript entries |
| `GET /api/request/<id>` | One conventional request detail |
| `GET /api/status`, `GET /api/events`, `POST /api/sync`, `POST /api/close` | Live status, SSE updates, background sync, and page close |
| `GET /api/tracking`, `GET /api/tracking/projects` | Project tracking data |

Range parameters are `range=<1h|24h|2d|3d|7d|30d|90d|all>` where supported.
The API is local-only by default and follows the same Host allowlist as the
dashboard page.

## Related

- [CLI reference](./cli-reference.md) — `zetacode stats` and launch flags.
- [Settings](./settings.md) — model roles, including `judge`.
- [Zeta features](./zeta-features.md) — why the dashboard differs from upstream.
- [user-facing packages](./user-facing-packages.md) — package ownership and CLI
  entry points.
