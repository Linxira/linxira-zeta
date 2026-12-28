# 0228. Activate the Zeta Terminal 1.5.45 release line for the next Linux image

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (explicit 2026-12-28 release request: finish this batch, release it, then continue polishing Terminal; the next official Linux image requires Terminal to publish normally)
- **Links:** [0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [0162](0162-release-order-clean-main-mygo-team-tsp.md), [0124](0124-terminal-1-5-25-mygo-host.md), [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [0215](0215-terminal-acp-catalog-and-thin-fetch.md), [0219](0219-terminal-version-manager.md), [0223](0223-terminal-embedded-pdf-and-sqlite-engines.md), [0224](0224-terminal-direct-ssh-and-lkb-knowledge-base.md), [release](../release.md), [Terminal release workflow](../../.github/workflows/terminal-release.yml)

## Context

ADR-0163 kept the independent `zeta-terminal-v*` release line dormant until
the Zeta Code 2.0 release decision. Since the last published Terminal release
(1.5.27), the tree has accumulated the thin MyGo host, ACP catalog/auth/secret
handling, native PDF/HTML/SSH/LKB/SQLite/Notes basics, Linxira OS bootstrap and
autostart, and native TSP/UX fixes. The owner now explicitly directs that the
current batch be released and that Terminal be able to publish normally for
the next official Linux image; continuing TSP/notification/sound polish happens
after this release, not as a reason to leave the Linux image without a
releasable Terminal.

## Decision

1. **Activate the Terminal release line for 1.5.45.** This owner decision
   supersedes the ADR-0163 dormancy hold for the `zeta-terminal-v1.5.45`
   component release (and subsequent releases the owner directs). Terminal
   remains an independent component line: `zeta-terminal-v1.5.45` is not
   attached to the Zetacode `v1.5.45` GitHub Release and does not share its
   assets or version gate.
2. **Release the current thin host-only payload.** The 1.5.45 Terminal release
   ships the MyGo host plus the target-platform `dist/` runtime payload for
   Linux x64 and Windows x64; it does not bundle `zetacode`, `zetaide`, or ACP
   agent components. Version manifests and `terminal/package-lock.json` match
   1.5.45; `release-scope.json` declares the Terminal 1.5.45 REQ/ADR scope; the
   component version gate and `terminal-release.yml` build/package gates must
   pass before publication.
3. **Keep the dormant-line defaults for everything else.** ADR-0163's general
   rule remains the default outside owner-directed releases; no automatic
   Terminal tag is created by a Zetacode release, and future activation still
   requires the owner's release decision.
4. **Post-release Terminal polish is separate.** TSP display/clickability,
   update notifications, and royalty-free notification sounds continue after
   this release and ship in a later release; they do not block 1.5.45.

## Consequences

- The next Linux image can consume a published Terminal release built from the
  current native basics and thin-host contract.
- Terminal version bumps/commits remain isolated from the Zetacode lockstep
  version line; `scripts/release-component.ts terminal 1.5.45` owns the
  `chore: bump terminal version to 1.5.45` commit and tag.
- The `zeta-terminal-v1.5.45` tag triggers `terminal-release.yml` and its
  `notify-packages` handoff after the GitHub Release is created; failure in the
  packaging matrix leaves no published release and must be fixed before retry.
- ADR-0163 remains the historical record; this ADR is the explicit owner
  activation for 1.5.45.

## Alternatives

- **Keep Terminal dormant until 2.0** — rejected by the owner's explicit
  request and the next Linux image requirement.
- **Attach Terminal assets to the Zetacode release** — rejected: Terminal is
  an independent component line and the workflows/assets stay separate.
- **Wait for all TSP/notification polish before releasing Terminal** — rejected:
  the current batch is releasable now; polish continues after release.

## Links

- [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [ADR-0215](0215-terminal-acp-catalog-and-thin-fetch.md), [ADR-0219](0219-terminal-version-manager.md), [ADR-0223](0223-terminal-embedded-pdf-and-sqlite-engines.md), [ADR-0224](0224-terminal-direct-ssh-and-lkb-knowledge-base.md)
- [Terminal release workflow](../../.github/workflows/terminal-release.yml), [Terminal packager](../../scripts/package-terminal-mygo.ts), [Release](../release.md)
