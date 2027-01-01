# Zeta Enterprise Hub (Go) — foundation slice

`zeta-hub` is the standalone enterprise gateway for the 1.6.0 line. It is an
authenticating, entitlement- and quota-enforcing, metering edge in front of the
existing TypeScript `zetacode auth-gateway`. Provider credentials, OAuth
refresh, account pools, and provider protocol handling stay in the TypeScript
gateway and never enter this module.

This directory is **not** used by `zetacode serve`, the `zetacode` CLI, Zeta
Terminal, npm packages, or any local/personal profile. It is never part of the
`zeta/pi` image. There is no root `go.work` and no Bun workspace entry.

## Current scope (1.6.0 first vertical slice)

Implemented:

- Standalone Go module with all packages under `internal/`.
- PostgreSQL schema `0001_core` + `0002_reporting`: orgs, teams, principals,
  org caps, team grants, org/team quotas, API keys, append-only audit, body-free
  usage events, request ledger, usage counters, board progress, worker status,
  and immutable report snapshots.
- Key format, generation, hashing, and verification (`zhk_...`).
- Pure entitlement intersection and UTC quota policy with tests.
- Body-free reporting foundations: Work board progress events, first-level
  heterogeneous worker status, and zero-token daily/weekly snapshots for the
  `/factory` leadership view.
- Explicit usage coverage: `usage_status` is `reported`, `not_reported`, or
  `not_applicable`; the database rejects positive tokens for a non-reported
  event. External ACP workers that do not return usage are never synthesized.
- Admin CLI: `org`, `team`, `principal`, `grant`, `quota`, `key`, `usage`,
  `snapshot`, `audit`, `migrate`, `doctor`, `version`, and `serve`.
- The inference proxy for the pinned pi-native and OpenAI Chat Completions
  routes, with key authentication, org∩team entitlement, UTC quota admission,
  a request ledger, usage settlement, and catalog filtering. See
  [Inference surface](#inference-surface).
- Metering parsers for both wire formats (SSE and buffered JSON), with an
  explicit `not_reported` outcome instead of synthesized tokens.
- Dockerfile and compose definition for the hub, PostgreSQL, and migrations.

Deliberately not implemented yet:

- Every other inference route: Anthropic Messages, OpenAI Responses, Gemini
  native, pi-native non-stream callers, images, audio, embeddings, rerank, and
  video. `POST /v1/messages`, `POST /v1/responses`, and the media paths return
  the hub's 404 rather than a half-working proxy. Each needs its own meter
  adapter before it may be enabled.
- An in-process retry queue or an automatic reconciliation job. Settlement is
  synchronous; a row left `open` is the durable signal, and
  `zeta-hub usage requests --org <slug> --status open` is how an operator finds
  it.
- Per-key in-flight limits (`server.max_inflight_per_key` is validated but the
  global cap is what the first slice enforces), cost quota enforcement, and
  retention jobs.
- HTTP ingestion endpoints for board/worker events, and the `/factory` UI
  rendering itself. This module stores the body-free aggregates; the existing
  TS runtime owns the leadership surface and its access control.
- The admin HTTP API, SSO/OIDC, observability dashboards, retention jobs,
  billing, and multi-region HA.
- Approval workflows. The first slice is reporting/aggregation only.

## Build and test

Go 1.26+ (the module declares `go 1.26.8`, matching the `terminal/` precedent).

```sh
go build ./...
go test -race ./...
go vet ./...
```

Store integration tests need a real PostgreSQL and are skipped unless
`ZETA_HUB_TEST_DATABASE_URL` is set:

```sh
ZETA_HUB_TEST_DATABASE_URL=postgres://zeta_hub:test@127.0.0.1:5432/zeta_hub_test?sslmode=disable \
  go test -race -tags=integration ./internal/store/...
```

A clean checkout can also use the Makefile: `make check`, `make build`.

## CLI

Commands and exit codes:

| Exit | Meaning |
|---|---|
| 0 | ok |
| 1 | generic error |
| 2 | usage error (bad flag, invalid input) |
| 3 | not found |
| 4 | conflict (duplicate, already revoked) |
| 5 | auth/permission |
| 6 | unavailable (database, schema, gateway) |

`key issue` prints the secret to **stdout** and metadata to **stderr**, so
`KEY="$(zeta-hub key issue ...)"` captures only the token. With `--json` it
emits a single object containing `token` and a show-once warning. The secret
and its hash are never listed, logged, or audited.

```sh
export ZETA_HUB_DATABASE_URL='postgres://zeta_hub:...@127.0.0.1:5432/zeta_hub?sslmode=disable'

zeta-hub migrate up
zeta-hub doctor --json

zeta-hub org create --slug acme --name "Acme"
zeta-hub team create --org acme --slug platform --name "Platform"
zeta-hub principal create --org acme --team platform --slug alice \
  --name "Alice" --email alice@acme.test --kind person

zeta-hub grant add --org acme --model 'anthropic/*' --kind chat
zeta-hub grant add --org acme --team platform --model 'anthropic/*' --kind chat
zeta-hub quota set --org acme --period month --tokens 10000000 --requests 100000
zeta-hub quota set --org acme --team platform --period month --tokens 1000000 --requests 10000

KEY="$(zeta-hub key issue --org acme --principal alice --label laptop --expires 2160h)"
```

Team grants must be covered by an org cap; team quotas may not exceed the org
limit for the same UTC day/month. Both rules are enforced by database triggers,
not only by the CLI.

Run the data plane against a privately running `zetacode auth-gateway`:

```sh
export ZETA_HUB_GATEWAY_URL='http://127.0.0.1:4000'
export ZETA_HUB_GATEWAY_TOKEN='<gateway bearer>'
zeta-hub serve --config ./deploy/zeta-hub.example.yml --insecure-http

curl -fsS http://127.0.0.1:8080/v1/pi/models -H "Authorization: Bearer $KEY"
```

Clients need no code change: set `transport: pi-native`, `baseUrl` to the hub,
and `apiKey` to the hub key on each provider entry, as documented for the
gateway in `docs/models.md`.

## Inference surface

`serve` answers exactly four public routes and nothing else:

| Method | Path | Protocol label | Grant kind |
|---|---|---|---|
| `POST` | `/v1/pi/stream` | `pi-native` | `chat` |
| `POST` | `/v1/chat/completions` | `openai-chat` | `chat` |
| `GET` | `/v1/pi/models` | `pi-native` | any kind the caller holds |
| `GET` | `/v1/models` | `openai-chat` | any kind the caller holds |

Anything else on the public listener answers `404`. `/v1/usage` and
`/v1/credentials/check` answer `401` without a key and `403` with one, using the
pinned gateway message `client tokens cannot read gateway-wide usage or
credential health`: a hub key is a scoped credential and never sees the
gateway's provider-wide data.

### Request pipeline

1. **Credential.** Exactly one of `Authorization: Bearer`, `x-api-key`, or
   `x-goog-api-key`. A `?key=` query parameter or two conflicting headers is a
   `400`. Any authentication failure — unknown, revoked, expired, disabled,
   moved team — is the same `401 invalid_api_key`.
2. **Model.** `modelId`, `model`, or `model.id` for pi-native; `model` for chat.
   The id must be provider-qualified (`anthropic/claude-sonnet-4-5`); a bare id
   is a `400`, because entitlement is evaluated per provider.
3. **Entitlement.** The model must be covered by an org cap **and** a team grant
   of the route kind. A denial is `404 unknown_model` with the gateway's
   wording, so an unentitled caller cannot map the catalog.
4. **Quota admission.** Every configured UTC period (`day`, `month`) is checked
   against settled counters. A denial is `429 quota_exceeded` with
   `Retry-After`, `x-zeta-quota-scope`, and the period reset in
   `x-zeta-quota-reset`. Admission does not reserve tokens, so concurrent
   requests can overshoot by at most `server.max_inflight × max_tokens`.
5. **Request ledger.** A body-free `request_ledger` row is written before the
   gateway is contacted. If that write fails the hub answers `503` rather than
   serve traffic it cannot record.
6. **Forwarding.** The request is sent to the private auth-gateway with the hub's
   gateway token; the client's key is never forwarded and the exact request
   bytes are preserved, so prompt-cache identity is unaffected.
7. **Relay and settle.** The response is relayed byte for byte and flushed per
   chunk. After the last byte the hub writes the usage event, the admission
   counters, the ledger status, and the key's `last_used_at` in one transaction.

Settlement is idempotent (`INSERT ... ON CONFLICT (request_id) DO NOTHING`). A
failure leaves the ledger row `open`, logs it, and increments
`zeta_hub_usage_settle_failures_total`; there is no in-process queue, so nothing
accumulates in memory and the hub keeps serving. The operator view is
`zeta-hub usage requests --org <slug> [--status open] [--since <RFC3339>]
[--json]`, and `zeta-hub usage summary` prints per-model and per-principal
metadata with `TOKENS KNOWN` and `NOT REPORTED` coverage columns.

### Error contract

| Status | Type | When |
|---|---|---|
| `400` | `invalid_request_error` | key placement, malformed body, missing or bare model |
| `401` | `invalid_api_key` | missing, unknown, revoked, expired, or mismatched key |
| `403` | — | gateway-wide usage/credential health reads |
| `404` | `unknown_model` | model outside org∩team entitlement |
| `405` | `invalid_request_error` | wrong method for a known route |
| `413` | `invalid_request_error` | body above `metering.max_body_bytes` |
| `429` | `quota_exceeded` | org or team request/token quota |
| `502` | `upstream_auth_error` | the gateway rejected the hub's own token |
| `503` | `upstream_unavailable` | storage or gateway unreachable |

Bodies use the format's own envelope: pi-native `{error:{type,message}}` with
`Cache-Control: no-store`, OpenAI chat `{error:{type,message}}`. A gateway `4xx`
that is not about the hub's token is relayed unchanged, so a provider's or the
gateway's own message reaches the client verbatim.

### Metering

| Route | Source of truth | Coverage |
|---|---|---|
| pi-native stream | terminal `done` event's `message.usage` (`input`, `output`, `cacheRead`, `cacheWrite`, `cost.total`); a terminal `error` event's usage is kept when the provider billed a partial turn | exact when the gateway reports it |
| pi-native non-stream | `{message.usage}` | exact when reported |
| OpenAI chat non-stream | `usage` object; cached prompt tokens are split out of `prompt_tokens`; cost from `x-litellm-response-cost` | exact when reported |
| OpenAI chat stream | final chunk's `usage`, only present when the caller sent `stream_options.include_usage` | `not_reported` without it |

`usage_status` is never invented. A served request with no observable usage is
`not_reported` with zero tokens, `cost_source=unknown`, and `requests=1`; a
request the upstream never accepted is `not_applicable` and is not billable.
The usage read model surfaces both as `tokenKnownRequests` and
`notReportedRequests`.

### Headers

Forwarded to the gateway: `content-type`, `accept`, the `x-stainless-` family,
and the header names the pinned gateway reads for caller trust and prompt-cache
identity (`anthropic-*`, `openai-*`, `chatgpt-account-id`, `originator`,
`session-id`, `thread-id`, `session_id`, `conversation_id`, `x-prompt-cache-key`,
`x-session-id`, `x-conversation-id`, `x-claude-code-session-id`,
`x-session-affinity`) plus the attribution headers `x-zeta-install-id`,
`x-zeta-app`, `x-zeta-hostname`. Nothing else leaves the hub: no cookie, no
`x-forwarded-*`, no tenant id.

`Accept-Encoding: identity` is set deliberately. The hub has to read the
response to meter it, and a compressed stream would make every request
`not_reported`. Response headers are relayed except hop-by-hop framing,
`set-cookie`, and `x-litellm-model-api-base` (which would leak a provider base
URL).

### Catalog filtering

`GET /v1/models` and `GET /v1/pi/models` are fetched with the gateway token,
then filtered to the caller's org∩team grants by route kind. Rows are copied
through byte for byte, so catalog metadata the hub does not model — limits,
thinking ladders, pricing — reaches the client unchanged. A row that cannot be
attributed to a provider is dropped. The body is re-encoded, so `Content-Length`
is recomputed and `Content-Encoding`/`ETag` are dropped.

## Key format

```text
zhk_<26-char Crockford base32 public id>_<43-char base64url secret>
```

32 random bytes for the secret, 16 for the public id. Only
`SHA-256(full token)` is stored (`api_keys.secret_hash`, `bytea`, 32 bytes).
The public id is the lookup key. Verification is constant-time. Revocation is
immediate for new requests; in-flight requests admitted before revocation may
finish. Rotating a key keeps the old one valid for a bounded grace window.

## Schema invariants

- Two tenancy levels only: `orgs` → `teams`. No nested org, no key shared by
  two teams, no silent team reassignment.
- `principals` have one current team. Moving or disabling a principal revokes
  every unrevoked key in the same transaction; historical `usage_events` keep
  the team copied at request time.
- Every team grant must be covered by an org cap of the same kind. Removing an
  org cap that would leave a team grant uncovered is refused.
- Team limits may not exceed the org limit for the same period/metric, and an
  org limit may not be lowered below an existing team limit.
- `audit_events` is append-only via trigger and caps metadata at 8 KiB.
- `usage_events` and `request_ledger` are body-free: no prompt, transcript,
  model output, request/response body, header bag, URL, or file content
  columns. A unit test asserts the exact column allowlist.
- `usage_events.request_id` is unique and settlement is
  `INSERT ... ON CONFLICT DO NOTHING`; counters are upserted in the same
  transaction. Token fields are non-negative; cost is integer micro-USD.
- `usage_events` carries `usage_status`. A `not_reported`/`not_applicable`
  event must have zero tokens and cost and `cost_source='unknown'`; the
  database rejects synthesized usage.
- `board_progress_events` stores opaque board/item ids, status, and progress
  basis points only. `worker_status_events` stores worker kind, transport,
  status, and token-reporting capability, not token values.
- `report_snapshots` stores immutable zero-token aggregates (`day` or `week`,
  Monday UTC) with a uniqueness key per org/team/period; JSON aggregates are
  size-capped at 16 KiB and contain no content.

## Configuration

Search order: `./zeta-hub.yml`, `$XDG_CONFIG_HOME/zeta-hub/config.yml`,
`/etc/zeta-hub/config.yml`; `--config` wins. Environment overrides:
`ZETA_HUB_CONFIG`, `ZETA_HUB_DATABASE_URL`, `ZETA_HUB_GATEWAY_URL`,
`ZETA_HUB_GATEWAY_TOKEN`, `ZETA_HUB_ADMIN_TOKEN`, `ZETA_HUB_LOG_LEVEL`.

Unknown YAML keys are rejected, so provider credentials cannot be pasted into
hub config. The only secret is the private gateway token; prefer the
environment or a `0600` file. `doctor` and errors print only redacted DSNs.

`serve` refuses a non-loopback bind without TLS unless `--insecure-http` is
explicit (compose uses it because Caddy terminates TLS). `allow_no_auth` is
allowed only for a loopback gateway. `metering.enabled` must stay `true`: the
hub is a metering edge and refuses to run a mode where traffic would be served
without a usage record.

## Docker and compose

Build context is the repository root:

```sh
docker build -f enterprise/hub/deploy/Dockerfile -t zeta-hub:dev .
```

`deploy/compose.yml` runs PostgreSQL 17, a one-shot `migrate` service, and a
nonroot, read-only hub. The hub container has no shell; health checks are made
from the host or a sidecar. The public port is meant to sit behind a TLS proxy
(`deploy/Caddyfile.example`); metrics and health stay on `127.0.0.1:9090` and
must not be published.

The TypeScript `auth-gateway` is not built or started here. Run the existing
binary privately and point `ZETA_HUB_GATEWAY_URL` at it.

## Layout

```text
cmd/zeta-hub/        entrypoint
internal/cli/        admin CLI
internal/config/     YAML/env config and validation
internal/keys/       token format, hash, verify
internal/policy/     entitlement and UTC quota rules (pure)
internal/store/      PostgreSQL persistence and migrations runner
internal/gateway/    health/catalog client and the streaming inference forwarder
internal/meter/      body-free usage event contract and wire parsers
internal/proxy/      public inference pipeline: auth, entitlement, quota, relay, settle
internal/reporting/  board/worker/snapshot contracts and UTC week windows
internal/server/     public/admin listeners, tracing id, streaming-safe writer
internal/observability/
migrations/          embedded SQL migrations
api/                 usage-event JSON schema
deploy/              Dockerfile, compose, example config
```

## License

`enterprise/hub` is licensed **AGPL-3.0-only**; see [`LICENSE`](LICENSE). A
separate commercial license is available from the owner. The rest of the Zeta
repository keeps its existing MIT/Apache-2.0 licensing. This module is not
linked into `zetacode serve`, Zeta Terminal, npm packages, or local profiles.

## Reporting contracts (first vertical slice)

The hub is the metadata aggregation substrate for the existing `/factory`
leadership view. It does not render the view and does not call a model.

- Board progress: `board_progress_events` from Work, keyed by opaque
  `board_id`/`item_id`, with `item_kind` (`task`, `milestone`, `review`,
  `issue`, `other`), `status` (`queued`, `in_progress`, `blocked`, `done`,
  `failed`, `cancelled`), and `progress_bp` (0–10000). No task text.
- Worker status: `worker_status_events` pins the same enums as the migration:
  `worker_kind IN ('codex', 'claude-code', 'antigravity', 'omp', 'pi',
  'deepseek-harness', 'other')`, `transport IN ('native', 'acp', 'http',
  'other')`, `status IN ('online', 'busy', 'idle', 'degraded', 'offline',
  'unknown')` and `token_reporting IN ('reported', 'not_reported',
  'not_applicable')`.
- Usage/token events: `usage_events` remains the per-request metadata ledger.
  Its `usage_status` marks coverage; aggregates expose
  `tokenKnownRequests` and `notReportedRequests` so unknown usage is visible
  and never counted as zero-dollar, zero-token success.
- Snapshots: `zeta-hub snapshot generate --org <slug> [--team <slug>]
  --period day|week` writes one `report_snapshots` row per scope/window. It is
  idempotent and template-only (`generator: "hub-zero-token-v1"`); no model
  call, no narrative.

Snapshot JSON (the contract the parent can adapt for `/factory`):

```json
{
  "id": "uuid",
  "orgId": "uuid",
  "teamId": "uuid",
  "periodKind": "day",
  "periodStartMs": 1798675200000,
  "periodEndMs": 1798761600000,
  "generatedAtMs": 1798729809908,
  "generator": "hub-zero-token-v1",
  "totals": {
    "requests": 3,
    "inputTokens": 160,
    "outputTokens": 230,
    "cacheReadTokens": 0,
    "cacheWriteTokens": 0,
    "costUsd": 0.155,
    "costKnownRequests": 2,
    "tokenKnownRequests": 2,
    "notReportedRequests": 1
  },
  "board": {"events": 3, "itemsByStatus": {"done": 1, "blocked": 1}},
  "workers": {
    "workers": 2,
    "byKind": {"codex": 1, "claude-code": 1},
    "byStatus": {"busy": 1, "idle": 1},
    "tokenReporting": {"reported": 1, "not_reported": 1}
  }
}
```

Board status is the latest observation per item within the window; worker
status is the latest observation per worker. Window boundaries are UTC, and
weeks start Monday. Snapshots are immutable per scope/window: generate after
the window closes; a later generate returns the stored snapshot. The admin HTTP
API that would serve this JSON is Stage 2.
