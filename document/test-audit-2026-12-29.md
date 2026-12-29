# Zeta test volume, naming, and coverage audit (2026-12-29)

Scope: Zeta-owned surfaces only. Excludes `retired/`, `desktop/`, and `temp/`.
Counts come from tracked files (`git ls-files`) and source scans; approximate
case counts are test/it declarations, not executed cases.

## Volume

| Surface | Test files | Approximate cases / functions |
| --- | ---: | ---: |
| TypeScript packages (`packages/**/*.test.ts(x)`) | 3,853 | 38,250 `test`/`it` declarations |
| — `packages/coding-agent` | 2,570 | largest suite; CI splits into singleton/UI/runtime/native/browser buckets |
| — `packages/ai` | 557 | provider and transport tests |
| — `packages/catalog` | 163 | catalog and pricing tests |
| — `packages/utils` | 99 | shared utilities |
| — `packages/omptype` | 87 | schema validation |
| — `packages/mnemopi` | 81 | memory tests |
| — `packages/tui` | 75 | renderer/terminal tests |
| — `packages/stats` | 48 | run as the dedicated orphan suite in `ci.yml` |
| Rust (`crates/**`) | 80 test files / integration dirs | 8,365 `#[test]` / `#[tokio::test]` attributes |
| Terminal Go (`terminal/**/*_test.go`) | 165 | 933 `func Test*` (100 files in `terminal/mygo-trial`) |
| Terminal frontend (`terminal/**/*.test.ts(x)`) | 79 | Vitest; all use `.test.ts(x)` |

Retired surfaces contribute 251 tracked test files (`retired/web-app` 250,
`desktop/scripts` 1); none are in root workspace test buckets or Terminal CI.

## Naming and skip hygiene

- TypeScript packages use only `*.test.ts` / `*.test.tsx`; no `.spec` or
  `_test` variants were found.
- Terminal frontend uses only `*.test.ts` / `*.test.tsx` (79 files).
- Go tests use standard `*_test.go` (`func Test*`); Rust uses inline
  `#[test]`/`#[tokio::test]` and integration test directories.
- Unconditional TS skips (`test.skip`/`it.skip`/`describe.skip`/`.todo`) in
  tracked package tests: **0**. The 691 matches for `skipIf`/conditional markers
  are platform/environment gates, not hidden passes.
- Conditional/ignored tests remain worth periodic review: Rust `#[ignore]` 67,
  Go `t.Skip` 26, Terminal frontend skip marker 1.

## Coverage and gaps

- `.github/workflows/coverage.yml` is a weekly/manual, **report-only** LCOV
  workflow. It covers `packages/{agent,ai,catalog,utils}` and a coding-agent
  core sample (`test/session`, `test/session-manager`, `test/config`,
  `test/core`); it does not gate merges or publish a threshold.
- No coverage workflow exists for Rust (`crates/`), Terminal Go
  (`terminal/`, `terminal/mygo-trial`), or Terminal frontend (Vitest config
  has Istanbul coverage but CI runs `npm test -- --run` without `--coverage`).
- Root TS CI partitions all non-retired workspace packages and handles
  `packages/stats` explicitly; Terminal CI runs frontend typecheck + Vitest,
  Go tests (Linux full, Windows shell detection), and MyGo host tests.
- Coverage should be treated as a trend signal, not a completeness proof:
  browser/native buckets and platform-conditional suites are the main blind
  spots, and Rust/Go/frontend have no coverage trend yet.
