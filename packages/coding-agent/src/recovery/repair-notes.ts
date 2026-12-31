/**
 * Human-readable repair notes shipped with the redacted diagnostics bundle.
 *
 * The notes are written for the user and for an external repair assistant the
 * user starts themselves. They never include credentials or workspace content,
 * and they do not offer an ACP/catalog handoff: Zeta only produces the bundle
 * and tells the user which local commands restore or roll back state.
 */
import type { DiagnosticsReport } from "./diagnostics";

export interface RepairNotesInput {
	report: DiagnosticsReport;
	redactions: number;
	tarName: string;
	bundleFileNames: readonly string[];
}

function formatSafeMode(report: DiagnosticsReport): string {
	const state = report.safeMode;
	if (!state.enabled) {
		return state.expired ? "off (the marker expired)" : "off";
	}
	const scope = state.readOnly ? "read-only" : "read-write";
	const reason = state.reason ? ` — reason: ${state.reason}` : "";
	return `on (${state.source}, ${scope})${reason}`;
}

function formatPoints(report: DiagnosticsReport): string {
	const points = report.recovery.points;
	if (points.length === 0) return "_No recovery points yet._";
	return points
		.slice(0, 5)
		.map(point => {
			const detail =
				point.kind === "quarantine"
					? `quarantine: ${point.quarantined.join(", ") || "no plugin recorded"}`
					: `${point.files} state file(s)`;
			return `- \`${point.id}\` (${point.kind}, ${detail})${point.error ? ` — ${point.error}` : ""}`;
		})
		.join("\n");
}

/** Render the Markdown repair notes (no secrets by construction). */
export function renderRepairNotes(input: RepairNotesInput): string {
	const { report } = input;
	const bundleFiles = input.bundleFileNames.map(name => `- \`${name}\``).join("\n");
	return `# Zeta Safe Mode repair notes

Generated: ${report.generatedAt}
Zeta: ${report.zetaVersion}
Platform: ${report.runtime.platform}/${report.runtime.arch}
Safe Mode: ${formatSafeMode(report)}
Config root: \`~/.zeta\`
Recovery points: ${report.recovery.points.length}

This bundle was produced by \`zetacode safe-mode bundle\`. It contains static,
redacted diagnostics only. It does **not** include auth stores, \`.env\` files,
API keys, session transcripts, or workspace files. ${input.redactions} value(s)
were redacted. Review \`diagnostics.json\` before sharing it with anyone.

## Bundle contents

${bundleFiles}
- \`${input.tarName}\` — the same files in one archive

## 1. Check the current state

\`\`\`sh
zetacode safe-mode status --json
zetacode plugin doctor --json
\`\`\`

Safe Mode hides plugins but keeps them installed and listed. A malformed
\`zeta-plugins.lock.json\` is reported rather than silently treated as empty.

## 2. Make a recovery point before changing anything

\`\`\`sh
zetacode safe-mode backup --reason "before repair"
zetacode safe-mode restore --list
\`\`\`

A recovery point copies the Safe Mode marker, the user plugin lockfile and
\`package.json\`, and the global agent settings (\`config.yml\`/\`config.yaml\`).
Copies are owner-only and written atomically; files outside this allowlist,
including credentials, are not copied. When there is nothing to copy the
command is a no-op and writes nothing.

## 3. Quarantine a broken plugin

\`\`\`sh
zetacode safe-mode quarantine <plugin-name> --reason "crashes on import"
zetacode safe-mode restore --list
\`\`\`

Quarantine moves the installed copy into the newest recovery point instead of
deleting it: the package directory (or link) is renamed, no lockfile entry is
rewritten, and nothing in the plugin's data directory is touched. Restoring
that point moves it back. If the plugin is installed in more than one scope,
every found copy is quarantined and recorded.

## 4. Restore or roll back

\`\`\`sh
zetacode safe-mode restore <point-id>
zetacode safe-mode restore latest
\`\`\`

Restore validates the explicit \`manifest.json\`, target containment, and every
backup SHA-256 before the first write. A corrupt or incomplete point is
refused with nothing changed. Before applying, it writes a \`pre-restore\`
recovery point; if a write fails mid-restore, every applied file and moved
plugin is rolled back and the error names the pre-restore point for manual
recovery. Files are published atomically; if the process itself is interrupted,
restore the listed \`pre-restore\` point to return to the state before the
restore.

## 5. Use an external repair agent (optional)

Zeta does not launch, connect to, or manage an external repair agent. There is
no ACP/catalog repair handoff, no hidden fallback, and no automatic failover.
If you want one, start it yourself — your own OMP, DeepSeek Harness, Pi, Codex,
Claude, or another CLI/desktop app — and give it a copy of this bundle and
these notes. Zeta never forwards \`process.env\`, credentials, tokens, or
workspace contents to it. Any workspace edits the external agent makes happen
under your control and outside Zeta.

## 6. Leave Safe Mode

\`\`\`sh
zetacode safe-mode off
\`\`\`

\`off\` always removes the global marker, even when the marker is corrupt. If
\`ZETA_SAFE_MODE\` is set in the environment, unset it too; the command warns
when Safe Mode remains active.

## Recent recovery points

${formatPoints(report)}

## Notes for the repair assistant

- Read \`diagnostics.json\` first; its \`pluginState.doctor\` checks and
  \`pluginState.roots[].lockfile\` entries identify schema and load problems.
- Do not ask Zeta to start an agent or to read the user's secrets. Work from
  this bundle and the on-disk files the user points you at.
- Prefer reversible steps: create a recovery point, quarantine instead of
  deleting, and restore by id if a change makes startup worse.
`;
}
