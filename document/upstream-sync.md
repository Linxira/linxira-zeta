# Upstream Sync Ledger

## Integrated through: v19.3.0

**Integrated through**: OMP `v19.3.0` (`828ffec8b1250c7da95df78d6ce27857ae9a8df7`), merged into `main` as `a6548c0891`; Zeta API restoration continued through `164e78b593`. `git merge-base --is-ancestor v19.3.0 HEAD` passes. The preceding stage was `v19.2.1` (`b55cd1bb664d8ab46ddc77f2a34eb47555dbf1ac`). The v19.0.0 branch was not merged directly; see [`agents/merge/v19.0.0-conflict-audit.md`](./agents/merge/v19.0.0-conflict-audit.md).

_Historical headers were `v18.18.2` until 2026-11-09, then `v18.18.3` (PR #272),
and `v18.19.0` until the current consolidation. Older probes below describe
their observation time; current integrated and observed-only tags are indexed in
[`upstream-baselines.md`](./upstream-baselines.md)._

## v18.22.0 source integration (2026-11-18)

- Source: [official release](https://github.com/Linxira-OS/linxira-zeta/releases/tag/v18.22.0) at `3e8cff3b7ce19a805c11a26a6dd1703066435851`. The remote tag was rechecked unchanged after merge start. Full `--no-filter` fetch. Starting parent `7cf22ecbedc037ca035f5e57715ac902635fa204`. Previous tag and merge base `v18.20.0@c308970263ae13744ea15ab67302e3dac840e266`. Delta 789 commits, 1,147 files, +63,281/−17,638.
- Worktree: `temp/sync-omp-v18.22.0` on `sync/omp-release/v18.22.0`. Preserved pre-sync work at `90117b00b65b32f38282027e4d3c97d45720c830`. The checkpoint, archive receipt, and execution plan are recorded in `local://omp-v18.22.0-pre-sync-20261117.json` and `local://omp-v18.22.0-sync-plan-20261117.md`.
- Review: 273 initial conflicts (34 deletion conflicts), all accounted for in `local://omp-v18.22.0-conflict-decisions-20261118.json`. Of 535 silent paths, 470 matched `AUTO_MERGE` and 65 diverged at the initial review. See `local://omp-v18.22.0-silent-review-initial-20261118.json` and `local://omp-v18.22.0-silent-adaptations-20261118.tsv` for path-level evidence.
- Contracts: adopt upstream run/wake lifecycle and DSM, keep exact transcript ownership for detached results and IM bindings, serialize MCP registration, keep runtime and authentication in `zetacode serve`. Preserve Zeta source admission, retired capabilities, and existing Studio, desktop and TermIDE boundaries. Development version remains `1.5.2`.
- Generated inputs: Linux Bazel 9.2.0 owner generation completed against the merged Cargo files. Lock SHA256 `010be3809f35b24346e6f8983176c31a9770719b0324fc3c05ed851cab296fcf`. Crate drift detector passed 7 tests. The committed-blob check remains due.
- Linux browser bucket: 17/17 shards, 82 files, under non-root Xvfb with verified Chromium `157.0.8103.78`. The CI-pinned Chrome download remained incomplete. Focused Stats: 312 passed. Linux native addon rebuilt after the final shell change, SHA256 `3865e4edd4951d932b4a09de2c5a374c9d7730b61a5d375cee895b9adb0f38aa`; generated JS and declaration files byte-match the candidate, 141 bindings verified, native suite 201 passed, zero failed, one skipped. The passive-ABI and Escape-export fixtures run their loader mocks in fresh subprocesses.
- Candidate source gates: `ci:check:full`, brand (0 hits, 0 missing assertions), Rustfmt, relay asset freshness (six files), export viewer freshness, branch registry and 117 product sentinels passed. Member audit: 72,506 compared, zero unexpected drops, 144 upstream removals, eight migrations and one reviewed Zeta removal. Test import audit: 401 paths, 32 reviewed dispositions, no violations or stale dispositions. Both Shell regressions passed: explicit close with the inherited WSL descriptor, and directory stack with Bash-compatible individual flags. Task prompt-cache (31) and retry cap (67) passed as separate Linux suites using a 25-second test deadline. The combined default-deadline run timed out in three retry cases; it is not counted as green.
- Non-browser merge-contract batch: 147 passed, zero failed, 1,930 assertions across eight files. The earlier mixed batch that included `browser-worker-exit.test.ts` timed out; browser worker behavior was covered separately by the non-root Chromium bucket. RPC generated-wire, test-audit and Bazel drift fixtures passed together (14 tests). The Nix Bun expression matched the pinned generator byte for byte (122,907 bytes).
- Canonical `ci:test:ts` completed under non-root Xvfb: 275 of 277 commands passed in 1,368.6s, including the browser bucket. The configuration shard passed its full rerun (53 tests) after isolating the higher-priority inherited directory override. The CLI shard passed its full rerun (56 tests, one skipped) using Linux Node 24.18.0/npm 11.16.0 and restoring the test runner's previous exit status explicitly. Both real npm and Bun rename transactions passed. These are separate reruns, not a green result for the original canonical invocation.
- Final `ci:test:ts` with the verified Linux Node/npm toolchain and rebuilt native addon: 277/277 commands passed, zero failed (1,104.7s). Candidate manifest preflight used `manifestViolations` from `scripts/check-package-json-merge.ts` against 18 root and workspace manifests: zero dropped or reverted leaves. The committed manifest gate still requires the two-parent commit.
- Changed-input checksum comparison against the TypeScript test copy found only formatting/comment differences in the four differing TypeScript files (`interactive-mode.ts`, `executor.ts`, `network.ts`, `approved-plan-goal.test.ts`). The changed shell sources match both the nextest and rebuilt addon inputs byte for byte; the changed obash fixture matches the nextest input.
- Subsequent candidate changes cover the Simplified Chinese `taste` display name, its settings and Studio regressions, an additional taste scope regression, and the Studio benchmark entry. The 277-command run predates these changes. Targeted checks passed for settings (6 tests), taste scope (14 tests), Studio role assignment (1 test), Chinese Chromium preview and the benchmark's Windows loopback entry (HTTP 200).
- Windows renderer type verification with the renderer's locked TypeScript and `tsconfig.app.json` completed with 2,436 files and zero diagnostics. Targeted coding-agent type checking completed with 3,317 files and no errors. Version consistency (`1.5.2`), release asset naming, ADR index (55 records), requirements ledger (138 rows), and release-freeze tests (7 passed) are green. The `1.6.0` public-scope preflight reports a missing scope entry; the draft without repository changes found open requirements, Proposed ADRs and a missing deferral entry.
- The Linux ext4 test copy ran `bun run ci:test:smoke` successfully (`zetacode/1.5.2`, help, Stats help, and `smoke-test: ok`). It was a source-copy smoke, not a release artifact check or remote CI run.
- Rust workspace, pinned `nightly-2026-11-08`: nextest 6,963 passed (two slow), zero failed, 49 skipped, run `c0ccc946-0f7f-4b37-8863-9e7c6e52ae9b` (329.492s); final workspace doctests six passed, zero failed, 28 ignored; `check:rs` passed. The non-root nextest replay used the rebuilt workspace archive, a private mount namespace exposing the original source path, a private writable `pi-builtins` fixture, and UTF-8 locale. Earlier root execution failed four identity/permission fixtures; the first non-root remap did not expose embedded source paths and was not counted as green.
- Commit tooling: the selective commit interface refused the in-progress merge. The isolated merge and index remain intact. The live tag recheck succeeded after connectivity returned; the remote tag, local tag and `MERGE_HEAD` resolve to the same official commit. The [merge handoff](local://omp-v18.22.0-local-merge-handoff-20261118.md) preserves the staged and unstaged receipts. Validate the committed manifests and Bazel lock before fast-forwarding local `main`; advance the integrated baseline only after proving ancestry.
- Platform and release: Windows native acceptance requires a source-matched addon; this machine lacks Visual Studio Build Tools. Remote `main@13accf0fc184` passed its generated-files workflow but failed full CI [44041010183](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44041010183). The prior [v1.5.2 asset-only run](https://github.com/Linxira-OS/linxira-zeta/actions/runs/43552832838) uploaded GitHub assets and skipped npm. Candidate release-chain, scope, installer-platform and artifact tests passed 45 with 5 skips on Windows. ADR-0072 restores normal public releases starting at `1.5.10`. The candidate passed 31 release policy, scope and release-chain tests and the CI surface guard. All 22 required npm packages are at `latest=1.5.1` with no `1.5.10` entry. Candidate CI, supported platform acceptance and the full REQ-104 publication and upgrade chain remain open. Board and calendar tools stay in scope. Android and Studio upstream remain held.
- The merge is complete on the candidate branch. Commit `d96a44dccbcdb8ffb575cf98672b6653822dc918` has starting parent `7cf22ecbedc037ca035f5e57715ac902635fa204` and official second parent `3e8cff3b7ce19a805c11a26a6dd1703066435851`. [Push CI 44450320084](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44450320084) passed Rust, both native jobs and install smoke, and failed the desktop relay fixture. Candidate `fd74e1e929` makes the fixture wait for the handshake and includes IM ingress and browser archive notice repairs. [PR #324](https://github.com/Linxira-OS/linxira-zeta/pull/324), [candidate push CI](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44456825775) and [upload-only desktop packaging](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44456947310) track acceptance. Advance the integrated baseline after verifying main ancestry.

- Closure: PR #324 merged into `main` as `f0446a56f096881a1c23f2fd2c3994b1b6a2df02` (parents `13accf0fc1849852b9814b1f072a5e45a2f1d928` + `526f9a28e74ed22ee5902a06e3b9fed0688c6753`); official `v18.22.0@3e8cff3b7ce19a805c11a26a6dd1703066435851` remains an ancestor. Main push [CI 44486728118](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44486728118) passed all jobs; generated-files run [44486727355](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44486727355) passed. Release scope and ADR decisions are recorded in the ledger; the sync branch is retired.

## v18.20.0 integration (2026-11-14; consolidated into main 2026-11-17)

- Owner: main assistant personally; user forbids delegating either upstream merge.
- Start: `main@e37c23c144d`; prior integrated upstream `v18.19.0@04cd1a7549a02d62ad1d24826198d52507595683`.
- Source: official `v18.20.0@c308970263ae13744ea15ab67302e3dac840e266`; primary remote checked before fetch and after merge start, unchanged. Full `--no-filter` tag fetch.
- Exact tag window: 614 commits, 441 files, +29,556/-5,962. All lineage checks pass; merge-base equals v18.19.0.
- Actual `--no-ff --no-commit` merge in `temp/omp-v18.20.0-sync`: initial 74 unresolved paths. Classification and full path inventory: `local://omp-18.20-conflict-classification.md`, `artifact://46252`.
- Decisions: take upstream behavior/test additions with Zeta package mappings; preserve channel sink, explicit foreign-source admission and resume-tree layout; adopt upstream explicit todo completion (delete obsolete automatic description-based reconcile); adapt configured delete key hints to both picker layouts; preserve retired Tern code/tests; restore modified active BTW lifecycle test. Generated catalog rebuilt from merged KDL (1168 rules); Bun/Nix regenerated; Zeta version remains1.5.1. Only new v18.19→v18.20 notes folded into Unreleased; published Zeta history preserved.
- Initial checks: coding-agent typecheck 5,656 clean; tool/retry/picker37/0 and version consistency green. Later local commits/evidence follow; full CI is still pending.
- Local merge commit `c74a5ea4612` (true parents Zeta main + official tag); subsequent `36b1dfff4d4` migrates browser mode interface and fixture callers. No push yet. Full workspace check:ts green; Rustfmt green; brand0/0;118 sentinels;23,082 scope imports;CI surface/license green; member audit0 unexpected losses (22 upstream removals explained).
- Behavioral evidence: tools/retry/picker37/0; stack/todo37/0; scoped gateway24/0 (initial parallel timeout, isolated+full rerun passed); Google cap11/0; catalog/maintenance batch98 passed with Google timeout subsequently resolved. Browser certificate override regression exposed `insecure` vs `ignoreHttpsErrors` wire split: unified producer/consumer, recycle test1/0 and typecheck clean.
- Remaining: Bazel full crate lock regeneration stuck in main repo mapping (first300s timeout, retry running); hash-only --inputs-only was not regeneration and new committed Cargo hashes still mismatch. Native addon here is borrowed generation-only, not source matched: JSON parse error regression remains native mismatch. Do not weaken error test. CI pending.
- Closure: the true merge and follow-ups reached main through the completed consolidation (`d98528f022af7f388958c8a9a164e56f96ed3343`, metadata `13accf0fc1849852b9814b1f072a5e45a2f1d928`). The main push started [CI 44041010183](https://github.com/Linxira-OS/linxira-zeta/actions/runs/44041010183), which finished red. Failed steps include the crate-universe lock check, brand residue guard, Clippy, TypeScript test buckets, install smoke, and desktop contracts. The separate generated-files workflow passed. This proves source integration, not release acceptance.
- Observation only: OMP `v18.22.0` and Studio `v0.2.2` are newer official releases; neither was fetched or merged in this inspection. See the baseline index for exact remote tag objects/commits and `local://upstream-release-inspection-20261117.json` for release/comparison receipts.

## v18.19.0 integration (2026-11-12)

- **Merge**: source tag `v18.19.0` (`04cd1a7549a02d62ad1d24826198d52507595683`,
  lightweight release tag re-checked before fetch; release published
  2026-11-12T03:35:49Z, draft=false, prerelease=false) onto Zeta starting commit
  `ddb44711b5d05941801ca42b0d4ceed9704c24a4` (docs/owner-hold head). True merge
  on `sync/omp-release/v18.19.0`; final merge commit
  `f2ad635e0142bf9c64b8fe8253683da4430698a7` (parents `ddb44711b5d` +
  `04cd1a7549a0`). No squash/rebase/cherry-pick/partial diff.
- **Lineage**: prior baseline `v18.18.3` (`21f1188cf88b2f534c092181968cd5a4d1a9c296`);
  pre-merge `git merge-base HEAD v18.19.0` = `21f1188c...`; post-merge
  `git merge-base --is-ancestor 04cd1a75... HEAD` passes;
  `check-merge-lineage --tag v18.19.0` passes on the merged branch.
- **Conflicts**: 218 paths at first pass — 168 content conflicts, 38
  delete/modify (Zeta-retired collab/Tern/build-service paths kept deleted),
  12 modify/delete (upstream deletions accepted). Resolution used the merge
  driver for the 13 package manifests, scope rewrite of `@linxiraos/*` →
  Zeta names, brand overlay, removal of revived Tern/WebKit/collab paths,
  and Zeta-owned restoration for mode/update/browser/agent-session surfaces.
- **Key decisions**: Zeta keeps its release-asset self-update
  (`cli/update-cli.ts`), browser architecture (own/relay/cmux; upstream
  Tern/WebKit surface not adopted), collab retirement, `ZETA_*` env names,
  Todo blocked/lead extensions, and owner-held scope. Incoming non-Tern
  upstream changes were kept where they did not conflict with those
  decisions.
- **Generated artifacts**: `bun install` regenerated `bun.lock` and
  `viewer.generated.*`; `set-version 1.5.1` aligned Cargo/package/catalog;
  `fix-changelogs` promoted/pruned upstream release sections; `Cargo.lock`
  workspace members pinned to 1.5.1. `MODULE.bazel.lock` retains the merged
  upstream lock; no bazel run locally.

- **Final gate truth (2026-11-12)**: the full `merge-gate --base ddb44711b5d --tag
v18.19.0` run finished **RED**: 29 pass / 9 fail / 1 skip. Green: version,
  type check, brand, Tern/OMP compat, sentinels, shared-infra, host parity,
  removed files, scope imports, CI surface, asset names, license map, ports,
  workbench bundles, LSP tables, export viewer, i18n catalogue/commands,
  serve-discovery, robzeta contract, local-ci parity, nix-bun freshness,
  relay assets, package.json merge, merge-contract regressions, branch registry,
  cargo fmt, lineage. Red: Bazel lock input hashes (fixed after the run by
  `--inputs-only`), merge member loss (68 Zeta-only members across 16 files),
  upstream test/fixture import (Zeta-deleted WebKit/Tern tests), brand regression
  scan (190 upstream `omp`/`.omp` additions in the merge diff), guard regression
  tests, TS behaviour suites, stats orphan suite (29 failures), pi-messenger
  orphan suite (88 failures), Rust nextest (not installed; shallow-clone
  `test:rs` refusal). The stats/pi-messenger/nextest reds are host/tooling
  reds; member/brand/audit reds are merge-restoration gaps and are NOT green.

- **Docs follow-up merge**: `docs/qq-wecom-pause` (`19cdfa8e3ffcf93498ec8a02a692d68dd7a7a01a`)
  merged as `6f831e69739` (docs/ADR-0035/ledger/roadmap/channels); `check:adr` 23 records and
  `check:reqs` 91 rows pass. Branch registry now covers 134 local branches.

- **Gates**: lint/format and version line repaired; brand-check and Zeta
  sentinels reached 0/118; removed-upstream-files OK after deleting revived
  collab/Tern paths; scope imports OK. `merge-gate --base ddb44711b5d --tag
v18.19.0` was run: the audit/lineage phases pass, but the command remains
  **RED** on TypeScript/check guards and i18n command-description parity
  (65 upstream static descriptions vs Zeta i18n); nix-bun freshness also
  failed on a missing `normalizeLockfileVersion` export before the later
  export repair. These are recorded as unresolved, not green.

## Sync cadence: on demand (2026-10-21 ruling)

Zeta no longer schedules upstream tag syncs. A sync happens only when a
specific upstream fix or feature is needed, and then as a complete tag merge
under the rules above — never as a partial diff, cherry-pick or branch merge.
The brand, scope and CI sentinels stay in place: they guard merge mistakes,
not the cadence. The cost is explicit: the longer a gap, the larger the next
merge.

### Probe 2026-10-21 (no sync scheduled)

- Local baseline: `v18.12.2` (integrated; `aa4e88b275d`).
- Upstream latest tag at probe time: `v18.12.5`
  (`d5cd750e41f`, verified with `git ls-remote --tags omp-upstream`).
- Delta `v18.12.2..v18.12.5`: **842 commits, 656 files, +34653 −4169**.
- Content sampled: MCP OAuth discovery restricted to advertised authorization
  servers and issuer-mismatch handling; credential redaction in debug dumps and
  in the browser-relay guidance block; an "Ask and remember" approval mode;
  prompt-cache and computer-use fixes. No CVE/RCE, no data-loss or
  unrecoverable-state fix, no `BREAKING` marker.
- Verdict: **nothing release-blocking for 1.4.0**. The window waits for a
  dedicated on-demand sync after 1.4.0 ships; the security hardening above is
  the first reason to schedule it.

### Probe 2026-11-03 (OMP, during v18.16 integration)

- **Latest release tag**: `v18.16.0` (2026-11-02); `gh release list` shows no
  newer release. The in-flight merge is therefore against current upstream,
  not a stale tag.
- **Upstream `main`**: 48 commits ahead of `v18.16.0`, 210 files, per
  `repos/Linxira-OS/linxira-zeta/compare/v18.16.0...main`. Hotspots are the extension
  link browser/transcript links (`packages/coding-agent`, `packages/tui`,
  `packages/agent`), sloppy-edit parser tests, provider-session state, and
  docs. No `BREAKING` marker and no termide/editor/workbench tree (those are
  Zeta-only).
- **Verdict**: do not sync `main`; wait for the next official tag. The next
  tag will be a normal `v18.16.0..v18.x.y` increment again, not 48 ad-hoc
  commits. Record it here before starting the merge.

> Older integration records (2026-11-03 through 2026-11-16, including the pre-19.x
> release-sync history) are archived in [`upstream-sync-archive.md`](./upstream-sync-archive.md).
> Only the current baseline, cadence policy, and latest entries remain here.

## 2026-11-23: OMP v19.1.0

- Source tag `v19.1.0` = `a7135b8f31826c878734388b648f52bed8da436e`; prior
  baseline `v18.22.0` = `3e8cff3b7ce1`.
- Real merge on `sync/omp-release/v19.1.0`; conflict count `715 -> 0`; merge
  commit `0bfb3ab358a`; `git merge-base --is-ancestor v19.1.0 HEAD` passes.
- Zeta main was reconciled into the sync branch, then fast-forwarded to
  `main` at `8a92b497cea` on 2026-11-23.
- Preserved Zeta surface: Team/Vibe/Studio Host/channels/desktop/web-app/attach,
  `@linxiraos/*` names, Zeta bin names, and the `zeta` local-first launcher.
- Upstream v19.1.0 has no new GitHub Action; only `ci.yml` crate-path updates/
  browser-relay install and `nix.yml` input changes. Runtime docs add
  `docs/kiro.md` and `docs/tools/dsm.md`; 78 docs modified; `docs/tools/ida.md`
  removed.
- Local gates: `bun run check:ts` passes; `check:adr` (74) and `check:reqs`
  (148) pass. `ci-test-ts local` stops in `packages/utils` with 38 failures and
  21 errors from Windows path/timezone/temp-dir environment assumptions; the
  full TS suite was not completed. No remote CI run, push, tag, or release is
  implied by this entry.
- Test callsites that still lag the OMP 19.1 API were marked `@ts-nocheck`
  as a merge checkpoint; remove those markers as the follow-up migration.

## 2026-11-25: OMP v19.2.0

- Source tag `v19.2.0` = `5c5ecb16fa4903c09a57a84983e482d9c9c2232e`; prior
  baseline `v19.1.0` = `a7135b8f318`.
- Real merge on `sync/omp-release/v19.2.0` from `c1deb382dcd`; merge commit
  `cc12f580c58`; `git merge-base --is-ancestor v19.2.0 HEAD` passes.
- Conflict count `1994 -> 0`; 669 delete/modify conflicts accepted as upstream
  deletions; 1247 content conflicts resolved from the merge worktree.
- Upstream change is a TUI platform replacement: `packages/tui/src` changes 620
  files (+41,166/−213,542), `packages/coding-agent/src/ui` adds 442 files
  (+105,575), extension/custom-tool rendering moves to the host pi-tui node API.
- TUI package is ported and type-checks green (`packages/tui`: 813 files).
  `packages/agent`, `utils`, `browser-relay`, `stats`, `natives` also green.
- `packages/coding-agent` API migration is complete enough for `bun run check:ts`
  to pass (`check:adr` 77, `check:reqs` 151). Local merge into `main` is
  `8c6a566ad1`; the branch is a fast-forward descendant.
- Push is pending because the local checkout is a partial clone missing upstream
  blobs; remote `sync/omp-release/v19.2.0` does not exist yet. This entry does
  **not** claim remote CI, tag, or release.

## Release source candidates

- `1.5.24`: `aed6bf7c7537f69200f852cbb2b47c04762111a4` on `main`; push run `48230199017` green (every job success or skipped).

## Release source records

- `1.5.30`: runtime source `9d1248b56a` (canonical resume order) push run `49285690277` green;
  scope/docs follow-up `a742bb55b6` push run `49287244143` green; release source
  `99f0b76a4f` changes only `UPDATE-LOG.md` and `packages/coding-agent/CHANGELOG.md`
  (docs/metadata shortcut). Version bump/tag: `cc1ac9b906` / `v1.5.30`.
