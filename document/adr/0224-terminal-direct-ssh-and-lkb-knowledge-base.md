# 0224. Terminal direct SSH profiles reuse the Wave backend; Knowledge Base is a read-only external LKB client

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (2026-12-28 Terminal basics request; implementation boundaries delegated to Terminal implementation)
- **Links:** [0195](0195-remote-ssh-managed-tunnel-and-host-registry.md), [0201](0201-remote-endpoint-device-auth.md), [0002](0002-four-data-store-boundaries.md), [LKB integration](../lkb-integration.md), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md), [SSH manager](../../terminal/mygo-trial/native/shell/ssh_connections.go), [Knowledge Base view](../../terminal/mygo-trial/native/shell/knowledgebase_view.go), [REQ-287](../requirements-ledger.md)

## Context

The native Terminal already had the Zetacode Remote SSH flow (ADR-0195), which
attaches to a remote `zetacode serve` through a managed tunnel. It did not offer
ordinary OpenSSH terminal profiles in its UI, and its document views had no
knowledge-base surface. The owner asked for direct SSH remote connection and a
Knowledge Base among Terminal's basic features, while the repository's LKB
contract (`document/lkb-integration.md`) requires Zeta to consume an external
Linxira Knowledge Base without implementing a second KB server, schema or local
index.

## Decision

1. **Direct SSH is a UI/client over the existing Wave backend SSH stack.**
   Native Terminal lists configured `connections.json` profiles and
   backend-discovered OpenSSH hosts, validates name/host/user/port/identity-path
   fields, and persists add/edit/remove through the existing
   `setconnectionsconfig` RPC. Connections open with `connensure` plus a normal
   terminal block whose `connection` meta is the canonical Wave connection name
   (the backend's naming, not a new `ssh://` syntax). The identity file is a
   path string only; Terminal never reads, copies or displays key contents and
   stores no passwords or private keys. OpenSSH config hosts stay read-only;
   the user's OpenSSH config is never rewritten. `Ctrl+G` merges local,
   configured and OpenSSH hosts with status, and File menu/add-panel/palette
   expose **SSH Connections**. Zetacode Remote SSH (`remote_ssh.go`,
   `zetacode remote attach`) remains a separate managed-tunnel flow. Backend
   `SetConnectionsConfigValue` now deletes nil keywords and removes empty
   entries so removal works through the existing RPC; no second SSH
   implementation or registry is introduced.

2. **Knowledge Base is a read-only client of external LKB HTTP REST.** A new
   `knowledgebase` native block view probes `GET /openapi.json`, lists spaces
   and pages, reads wiki pages as Markdown locally, and runs read-only
   Search/Answer through `POST /api/v1/query`, displaying citations,
   degraded channels, confidence, `knowledge_as_of` and mode. Configuration is
   environment-only: `LKB_URL` (default `http://127.0.0.1:7331`, matching
   solo `lkb serve`) and optional `LKB_TOKEN` then `LKB_API_TOKEN` for
   `Authorization: Bearer` access. The token stays in memory/in the header and
   is redacted from errors/UI/logs; no token or KB copy is persisted in block
   metadata or settings. Requests use unique `X-Request-Id` values, bounded
   timeouts/response sizes and no redirects. 401/403/409/429/5xx/network errors
   fail closed with actionable messages; no write/delete/admin requests, local
   index, cross-principal cache or silent local fallback are added.
   `external_session_id` is omitted because LKB's read-only query endpoint has
   no such field; binding it is a separate `kb.write` endpoint the view does not
   call. LKB code is not vendored (AGPL); only its public HTTP contract is
   consumed.

3. **Boundaries.** Both features live in the native MyGo host and leave TSP
   unchanged. Terminal's own README/guide and `document/lkb-integration.md`
   record the behavior; the existing `ssh.json` remote-host registry remains
   owned by the Remote SSH/Zetacode side.

## Consequences

- Users can manage and open ordinary SSH terminals from the native shell
  without touching `connections.json` by hand, while remote Zeta sessions keep
  their single-host ownership and tunnel path.
- A user can point the Knowledge Base view at a solo LKB loopback server or a
  paired team/enterprise server via environment variables; no secrets are
  copied to disk by Terminal, and offline/unauthorized states are honest.
- The backend `SetConnectionsConfigValue` deletion behavior must ship with the
  UI; an older backend would retain null keywords/empty entries after removal.
  OpenSSH-only hosts remain read-only and live `connchange` subscriptions are
  still refreshed on opening the manager/selector or after mutations.

## Alternatives

- **Implement a second SSH client in Go/yaml** — rejected: duplicates the
  Wave backend's OpenSSH/connection handling, host-key and agent behavior.
- **Use `zetacode remote attach` for ordinary shells** — rejected: that is a
  remote Zeta host flow, not a plain SSH terminal, and requires remote serve.
- **Store passwords/private keys in Terminal or `connections.json`** —
  rejected: agent/OpenSSH configuration owns authentication; only a path is
  stored.
- **Build a local knowledge base or index** — rejected by the LKB boundary
  (ADR-0002/`lkb-integration.md`): LKB owns schema, storage, search and ACL;
  Zeta is only a client.
- **Add LKB write/delete/admin controls now** — deferred: the default is
  read-only; writes need explicit approval and a separate `kb.write` contract.

## Links

- [ADR-0195](0195-remote-ssh-managed-tunnel-and-host-registry.md), [ADR-0201](0201-remote-endpoint-device-auth.md), [ADR-0002](0002-four-data-store-boundaries.md)
- [LKB client boundary](../lkb-integration.md), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md)
- [SSH manager](../../terminal/mygo-trial/native/shell/ssh_connections.go), [Knowledge Base view](../../terminal/mygo-trial/native/shell/knowledgebase_view.go)
