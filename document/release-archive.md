# Release Archive

Historical release readiness, retired bundle layout, downstream packaging contract, and old branch-retention text moved out of [`release.md`](./release.md). Current release procedure lives in release.md; these sections are historical evidence.

### 1.5.10 public-release readiness

[ADR-0071](adr/0071-zeta-1-5-10-public-release.md) selects `1.5.10` for the
next full public release. Run the standard pre-tag gates and publish the
supported GitHub assets and npm packages. Verify the upgrade from npm `1.5.1`.

1. The release source contains the verified official OMP `v18.22.0` merge. Release notes describe the verified support level for `gpt-6.2-astra` and `gpt-6.2-sol`. Evaluate GPT‑6.2 and `v18.22.2` after publishing before deciding whether to integrate that tag.
2. Every requirement in the approved release scope has source and behavior evidence. Each deferral records its approval and re-entry condition.
3. The owner has exercised the features in scope and confirmed their stability. Verify pairing and 2FA on supported clients. Keep the `board` and `calendar` tools. Dedicated pages, page editing, Outlook imports, Android delivery and mobile physical-device acceptance are out of scope.
4. SSH works against a real target across the features in scope.
5. Resolve known bugs affecting the release scope.

Publication requires the verified source CI run and the standard scope and artifact gates. ADR-0072 restores the regular release workflow; ADR-0071 records this version's feature exclusions.


### Workbench bundle layout (zetawork + zetacode + zetaide)

Installing `zetawork` installs the whole suite. `@linxiraos/main` pins
`@linxiraos/zeta` (bin `zetacode`) and `@linxiraos/ide` (bin `zetaide`) as
**companions** in the same `optionalDependencies` block that pins its platform
leaves — same exact version, same optional form (a companion unavailable for
the host must not fail the workbench install; each product's binary stays
inside its own `os`/`cpu`-gated leaf, so a Linux install never drags a Windows
payload). No binary is duplicated between packages.

Where each command lives per install shape (`<root>` = the npm prefix's
`node_modules/@linxiraos`):

| Shape                             | Windows x64                                                                                                                      | Linux x64                                                                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| npm install                       | `<root>/main-windows-x64/bin/zeta.exe`<br>`<root>/ide-windows-x64/bin/termide.exe`<br>`<root>/zeta/dist/cli.js` (bin `zetacode`)<br>`<root>/zeta/dist/cli-standalone.js` (bin `zeta`) | `<root>/main-linux-x64/bin/zeta-linux-x64`<br>`<root>/ide-linux-x64/bin/termide-linux-x64`<br>`<root>/zeta/dist/cli.js` (bin `zetacode`)<br>`<root>/zeta/dist/cli-standalone.js` (bin `zeta`) |
| Staged runtime / release archives | `zeta-ide-win-x64.exe`, `zeta-cli-windows-x64.exe`                                                                               | `zeta-ide-linux-x64`, `zeta-cli-linux-x64`                                                                                               |

The staged-runtime row is `packages/coding-agent/binaries/` — the one directory
`scripts/ci-release-build-binaries.ts` stages every product into and
`release_github` uploads from.

**Release surface (zetawork paused 2026-11-05; user ruling 2026-10-18 for
everything else).** Zetacode, zetaide and the packaging-time artifacts ship;
zetawork's TUI and the desktop product do not:

| Product          | Release assets                                                                                                                   | npm                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| zetacode         | `zeta-cli-{linux-x64,linux-musl-x64,windows-x64.exe}`                                                                            | `@linxiraos/zeta`                             |
| zetawork TUI     | — **paused** (2026-11-05): `zeta-work-*` left the build matrix and every release surface                                          | `@linxiraos/main` + the two leaves, only via the manual `publish_zetawork` gate |
| Linxira Zeta desktop (the complete product) | — **paused** (2026-11-05): the installer/AppImage/Arch packaging job is dispatch-only (`build_desktop_archives`)                   | **none** — the GUI never enters the npm chain. Component binaries keep their own `zeta-cli-*` / `zeta-ide-*` names |
| zetaide          | `zeta-ide-{linux-x64,win-x64.exe}`                                                                                               | `@linxiraos/ide`                              |
| editor           | — (cloud component)                                                                                                              | `@linxiraos/editor`                           |
| built-in example plugin | `zeta-plugin-example-<ver>.zip`（自进化示例环境：`scripts/build-example-plugin-zip.ts`，解压即含 `git` 历史） | 内置于 `@linxiraos/zeta` 的 `dist/builtin-plugins/` 与 Terminal 携带的 `zetacode` 二进制；无独立 npm 包 |

The Electron desktop (`zeta-desktop-*`) is gone for good. The zetawork GUI
mode and its installer set are paused with the workbench (2026-11-05): the
formats below describe the packing code that is kept dispatchable, not assets
a release publishes. Windows packaging produces an NSIS per-user installer
(`$LOCALAPPDATA\Programs\zetawork`) that installs the GUI, both companions and
the TUI beside each other, plus the legacy GUI-only zip (exe +
`WebView2Loader.dll`). Linux packaging produces the **Arch package**
(`.pkg.tar.zst`, `pacman -U`) and the AppImage; both install the GUI and the two
companions off PATH (`/usr/lib/zetawork/`, launched by the desktop entry), so
the product keeps exactly three commands: `zetawork`, `zetacode`, `zetaide`.

`release_desktop_archives` (Zeta-only job) assembles those archives from the
CLI and product legs. It is **dispatch-only** since 2026-11-05: a release never
runs it, `release_github` no longer waits on it, and the build matrix no longer
stages the zetawork legs it consumes, so a manual revival must stage
`zetawork-gui-*` / `zeta-work-*` itself. The Zetacode release surfaces hold
only the shipped families (`zeta-cli-*` plus the relay, example-plugin and root
texts); `zeta-ide-*` and `linxira-zeta-terminal-*` belong to their component
releases, and `zetawork` / `zetawork-desktop` are named unshipped so a staged
leg for one fails.
Every asset name carries the numeric version (`v` stripped).

**Windows icon surface** — all shipped `.exe` files (GUI, TUI, `zetacode`,
`zetaide`, `termide-editor`) embed the same committed logo from
`main/crates/zetawork-gui/assets/icon.ico`; the NSIS installer installs that
`.ico` and pins the Start Menu, desktop and Add/Remove icons to it rather than
relying on an Explorer fallback. `bun scripts/check-windows-icons.ts` runs in
the `check` job and, with `--binaries <exe…>`, in every Windows release leg;
it fails on a PE without `RT_ICON`/`RT_GROUP_ICON` or whose icon payload differs from the canonical `.ico`. `windres` resolution is
prefixed-tool aware (`x86_64-w64-mingw32-windres`) because the Ubuntu runner
does not provide a bare `windres`, and release builds panic instead of warning
when the resource cannot be compiled. TermIDE's build script materializes its
committed `.rc` template with an absolute icon path: older `windres` resolves
`ICON` paths against the CWD, while newer ones use the `.rc` directory. Bun's
cross-compiled Windows runtime may also carry its own icon group; the guard
checks the lowest-id group (the one Explorer selects) against the canonical
`.ico`. The NSIS script probes `${SOURCE_DIR}` once and picks the host
separator (`/` on the Linux runner, `\` on Windows) because makensis rejects a
foreign separator in `File` paths. The `win32-x64` zetacode leg runs on
`windows-2022` because Bun applies `windows.icon` only when compiling on
Windows; Linux cross-builds retain Bun's own icon group and no app icon.


### Linux downstream packaging contract (Linxira OS `[linxira]` repo)

From **1.1.19** Zeta ships as a system package in the Linxira OS mainline
(`document/roadmap.md` § P1). **Scope: the `zeta-desktop` shell (with its
bundled `zeta` CLI) only** — the vendored editor npm distribution
(`@linxiraos/editor*`) stays npm-only and never becomes a system package
(it has since retired outright: TTT payload removed 2026-10-16, package name
reserved).
The downstream driver is
`Linxira/packages` → `packages/zetabin` — a **release-asset PKGBUILD**
(`source=` points at the GitHub release asset, no `_commit` pin), wired into
their daily `sync-upstream.py` scanner via an `asset` track mode. Every
official release therefore auto-propagates to `[linxira]`/linxira-update
**only while this contract holds**; breaking any clause silently stalls the
system-package lane (the scanner skips, it does not error).

Frozen clauses — changing any of them requires coordinating with the
Linxira packages maintainers first:

1. **Asset name**: `zeta-desktop-<version>-linux-x64.tar.gz`, produced by
   `desktop/electron-builder.yml` (`artifactName: zeta-desktop-${version}-${os}-${arch}.${ext}`)
   and uploaded by the `release_github` job. The name template is load-bearing
   downstream; do not reformat it.
2. **Byte stability**: release assets are never re-uploaded or overwritten
   after publishing. Downstream reads the GitHub API asset `digest`
   (sha256) and pins it into the PKGBUILD — a re-upload under the same tag
   invalidates the pinned checksum. "Fix a bad asset" means cutting a new
   version, never replacing in place.
3. **Release shape**: stable releases must be non-draft, non-prerelease
   (`release_github` already sets `prerelease:` only for the canary channel —
   keep it that way); the scanner reads `releases/latest` only.
4. **Version identity**: the tag (`vX.Y.Z`), `desktop/package.json`
   (hence `${version}` in every asset name), and the shell's embedded
   version must agree — `check-version-consistency.ts` covers the desktop
   manifest; run it before tagging (release-v2 does).
5. `SHA256SUMS.txt` ships beside the assets (already generated and uploaded
   by `release_github`) as the human-audit copy; the machine source of truth
   is the per-asset API digest.

Post-release self-check (per cut):

- [ ] `gh release view vX.Y.Z` — non-draft, non-prerelease
- [ ] asset `zeta-desktop-X.Y.Z-linux-x64.tar.gz` present, plausible size
- [ ] tag / asset name / embedded desktop version all read `X.Y.Z`


### Branch naming & retention

Every ref has a fixed shape and a fixed lifetime. The same rules apply to
local refs and `origin`.

**Long-lived (kept indefinitely):**

| Ref                   | Shape                                             | Notes                                                  |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------ |
| Product trunk         | `main`                                            | sole integration target                                |
| Upstream mirror       | `sync/omp`                                        | fast-forward to `omp-upstream/main` only, never edited |
| Stable/version branch | `zeta/v<zeta>-<omp>` (e.g. `zeta/v1.1.10-17.3.8`) | one per shipped Zeta version; kept forever             |
| Backup namespace      | `backup/<remote>/main`, `backup/omp-tag/<tag>`    | disaster recovery; see below                           |

**Short-lived (delete on merge, local + remote):**

| Ref              | Shape                                  | Notes                               |
| ---------------- | -------------------------------------- | ----------------------------------- |
| OMP release sync | `sync/omp-release/<release>`           | deleted as soon as merged to `main` |
| Pi semantic port | `port/<scope>` / `port/pi-web/<scope>` | deleted as soon as merged           |
| Feature branch   | `feat/<scope>`                         | deleted as soon as merged           |

**Development branches (time-stamped, 3-month retention):**

A real development branch that cannot land quickly is named
`dev/<scope>/<YYYY-MM>` — the third field is the creation period, used to
decide when the branch is stale:

- Example: `dev/web-ui/2026-05`, `dev/gateway/2026-08`.
- Default retention is **3 months** from the creation period. A branch older
  than 3 months that is not merged and not actively worked is deleted
  (local + remote). When a dev branch is abandoned mid-flight, delete it
  rather than leaving it to rot.
- The exception is `dev/longtime/<scope>` — explicitly agreed long-lived
  development work that survives past 3 months. Keep it only when its
  retention was consciously decided; do not use `dev/longtime/` as a default.

**Backup retention:**

`backup/omp-tag/<tag>` keeps only the **recent stable OMP release baselines**
(the same two most recent tags that exist locally, currently `v18.1.13` and
`v18.1.14`). Older `backup/omp-tag/` entries are removed once the release
is superseded; full history stays reachable through `backup/omp/main`, which
mirrors `omp-upstream/main`.

- **macOS exit from the release surface (2026-10-01).** macOS is dropped from
  the release surface as of 2026-10-01; the darwin signing/notarization chain
  (`release_binary_hosted` darwin legs, `release_github_verify` codesign,
  `release_brew`) has been removed — restoring it requires rebuilding the
  entire chain. `scripts/ci-macos-sign.sh`,
  `scripts/ci-macos-upload-secrets.sh`, and `macos-entitlements.plist` no
  longer have any workflow references; keep-or-delete awaits an explicit
  decision.
