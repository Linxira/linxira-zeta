# 0223. Terminal embeds PDF.js for local PDF previews and a pure-Go SQLite engine for the read-only Database view

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (2026-12-28 Terminal basics request to finish PDF and database; dependency/license implementation choices delegated to Terminal implementation)
- **Links:** [0160](0160-terminal-native-go-ui.md), [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [0188](0188-terminal-built-in-document-views.md), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md), [PDF viewer](../../terminal/mygo-trial/native/pdfviewer), [Database view](../../terminal/mygo-trial/native/shell/database_sqlite.go), [REQ-287](../requirements-ledger.md)

## Context

The native MyGo Terminal preview previously treated PDFs as text/unsupported and
delegated them to the system browser (`terminal/README.md`), while its
read-only Database view spawned a system `sqlite3` executable and showed a
missing-engine state when that binary was absent (ADR-0188). The owner asked
for PDF and Database to work as real built-in Terminal features on the Linux
and Windows packaged hosts, without adding TSP work or requiring an external
browser/CLI.

## Decision

1. **Embedded PDF.js preview.** Local `.pdf` previews use the bundled
   `pdfjs-dist` 6.5.438 legacy build (Apache-2.0) and its required CMaps,
   standard fonts, WASM codecs and ICC profile, embedded into the Go host under
   `terminal/mygo-trial/native/pdfviewer/assets/pdfjs/`. Each preview starts an
   ephemeral loopback-only HTTP server with a per-run 32-byte token serving
   only the registered PDF bytes and the viewer assets, then displays it in a
   sandboxed MyGo `ui.WebView` (`Untrusted`, permissions/downloads/popups
   denied, navigation restricted to the viewer origin) with page navigation,
   fit width/page, zoom and text search. No runtime network/CDN access or
   external browser is used. Files over 128 MiB, missing/invalid headers,
   missing `%%EOF` in the tail, and encrypted PDFs fail with explicit in-view
   errors; headless/unavailable WebView environments show a native fallback.
   The vendored license texts remain beside their assets and are recorded in
   `terminal/ACKNOWLEDGEMENTS.md`.

2. **Embedded read-only SQLite engine.** The Database view uses the pure-Go
   `modernc.org/sqlite` v1.64.0 driver (BSD-3-Clause; SQLite 3.54.1 public
   domain) instead of spawning `sqlite3`. It opens an existing regular local
   file with read-only/immutable/query-only/defensive settings and preserves
   ADR-0188's statement allowlist (`SELECT`, read-only `PRAGMA`, `EXPLAIN`),
   64 KiB SQL limit, 5-second timeout/cancellation, 500 rows, 64 columns, 1 MiB
   output cap and schema bounds. Results are never persisted and no journal/WAL
   side files or database bytes are written. Invalid, encrypted, unreadable or
   missing files produce explicit localized errors. The missing-CLI engine
   path and CSV-subprocess code are removed.

3. **Scope and license accounting.** Both engines are internal to the native
   MyGo host; no wire/TSP contract changes. The PDF.js assets and SQLite module
   licenses are listed in `terminal/ACKNOWLEDGEMENTS.md`. This ADR satisfies
   ADR-0188's deferred requirement for a dependency/license ADR for a native
   SQLite engine; ADR-0188's local, bounded, block-scoped document contract
   otherwise remains in force.

## Consequences

- Packaged Linux and Windows hosts render PDFs in-app and read SQLite files
  without an external browser or `sqlite3` binary; binary size grows by the
  embedded PDF.js assets (roughly 5 MiB) and the pure-Go SQLite driver.
- `immutable=1` guarantees no database/WAL/shm side-file writes, at the cost
  that an uncheckpointed WAL sidecar is ignored (a cleanly closed WAL database
  reads correctly). Timeout is enforced at query preparation/first step and
  between rows; a driver call blocked mid-row cannot be preempted mid-step.
- PDF preflight is conservative: trailing data beyond 64 KiB after `%%EOF` or a
  trailing `/Encrypt` token may reject a PDF that PDF.js could otherwise render.
  The viewer's theme is set at open time; a live Terminal theme switch does not
  reload an already open WebView.

## Alternatives

- **Open PDFs in the system browser (previous behavior)** — rejected: leaves
  the Terminal without a built-in PDF feature and breaks the single-app
  experience.
- **Spawn `pdftoppm`/`mutool` or a native cgo PDF renderer** — rejected:
  external binary/cgo dependency and platform packaging burden; PDF.js is
  already browser-engine-independent and self-contained.
- **Load PDF.js from a CDN** — rejected: requires runtime network and weakens
  the offline/security boundary.
- **Keep system `sqlite3` CLI** — rejected: packaged hosts cannot guarantee the
  binary; pure-Go driver also removes a subprocess and its console-window risk.
- **Writable SQLite explorer** — rejected: ADR-0188 establishes read-only
  browsing; writes need a separate contract and approval model.

## Links

- [ADR-0188](0188-terminal-built-in-document-views.md), [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [ADR-0160](0160-terminal-native-go-ui.md)
- [PDF viewer package](../../terminal/mygo-trial/native/pdfviewer), [Database view](../../terminal/mygo-trial/native/shell/database_sqlite.go)
- [Terminal acknowledgements](../../terminal/ACKNOWLEDGEMENTS.md), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md)
