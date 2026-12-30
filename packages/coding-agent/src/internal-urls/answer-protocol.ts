/**
 * Protocol handler for `answer://` workspace answer artifacts.
 *
 * Files live under `<workspace>/.zeta/answer/<slug>.{html,md}` — workspace storage,
 * never `~/.zeta` or the session's `local://` artifacts root. HTML is the preferred
 * rich answer format in Terminal and goes through the shared offline-safe HTML gate
 * (strict CSP injected, scripts/external resources/forms/frames refused); Markdown
 * is bounded and used for concise answers and BTW. Writes are handler-owned so they
 * validate content, publish atomically, and return {@link AnswerArtifact} metadata
 * on the tool result for host/TUI auto-open.
 */
import type { ToolApprovalDecision } from "@linxiraos/pi-agent-core";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent } from "@linxiraos/pi-utils";
import {
	ANSWER_DIR_SEGMENT,
	ANSWER_HTML_MAX_BYTES,
	ANSWER_MARKDOWN_MAX_BYTES,
	ANSWER_SUBDIR,
	answerBasename,
	listAnswerFiles,
	locateAnswerArtifactFile,
	parseAnswerBasename,
	writeAnswerArtifact,
} from "../answer/answer-artifact";
import answerReferenceDoc from "../prompts/internal-urls/answer-reference.md" with { type: "text" };
import answerPromptDoc from "../prompts/internal-urls/answer.md" with { type: "text" };
import { ToolError } from "../tools/tool-errors";
import type { ToolSession } from "../tools";
import { ensureCreatableWithinRoot, ensureWithinRoot, validateRelativePath } from "./filesystem-resource";
import type {
	InternalResource,
	InternalUrl,
	InternalWriteResult,
	LocateOptions,
	ProtocolHandler,
	ResolveContext,
	SchemeHost,
	SchemeSpec,
	UrlCompletion,
	WriteContext,
} from "./types";

const SUBAGENT_REFUSAL = "Subagents cannot write answer:// artifacts; report through your result instead.";
const ANSWER_AUTHORITY_RE = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i;

/** Workspace root from caller context (session cwd); never falls back to home, temp, or local://. */
function requireAnswerWorkspace(context?: { cwd?: string; session?: ToolSession }): string {
	const cwd = context?.cwd ?? context?.session?.cwd;
	if (!cwd || cwd.trim() === "") {
		throw new ToolError("answer:// requires an active workspace directory (session cwd).");
	}
	return path.resolve(cwd);
}

/** Raw basename from the URL (`answer://slug.ext`); empty for the listing root. */
function extractAnswerBasename(url: InternalUrl): string {
	const host = url.rawHref?.match(ANSWER_AUTHORITY_RE)?.[1] ?? url.hostname;
	const pathname = url.rawPathname ?? url.pathname;
	const combined = host
		? pathname && pathname !== "/"
			? `${host}${pathname}`
			: host
		: pathname && pathname !== "/"
			? pathname.slice(1)
			: "";
	if (!combined) return "";

	let decoded: string;
	try {
		decoded = decodeURIComponent(combined.replaceAll("\\", "/"));
	} catch {
		throw new ToolError(`Invalid URL encoding in answer:// path: ${url.href}`);
	}
	validateRelativePath(decoded, "answer");
	if (decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\")) {
		throw new ToolError("answer:// accepts only a single lowercase kebab-case basename ending in .html or .md.");
	}
	if (!parseAnswerBasename(decoded)) {
		throw new ToolError(
			`answer:// filename must be a lowercase kebab-case basename ending in .html or .md: ${decoded.replace(/[\r\n]/g, "")}`,
		);
	}
	return decoded;
}

function answerWriteRefusal(session: ToolSession | undefined): string | undefined {
	if (session && (session.taskDepth ?? 0) > 0) return SUBAGENT_REFUSAL;
	return undefined;
}

function answerWriteTier(
	_url: InternalUrl,
	_content: string | undefined,
	session: ToolSession | undefined,
): ToolApprovalDecision {
	const reason = answerWriteRefusal(session);
	return reason ? { tier: "write", policy: "deny", reason } : "write";
}

async function realIfExists(target: string): Promise<string | null> {
	try {
		return await fs.realpath(target);
	} catch (error) {
		if (isEnoent(error)) return null;
		throw error;
	}
}

async function buildListing(url: InternalUrl, workspace: string): Promise<InternalResource> {
	const entries = await listAnswerFiles(workspace);
	const listing =
		entries.length === 0 ? "(empty)" : entries.map(entry => `- [${entry.basename}](${entry.url})`).join("\n");
	const root = path.resolve(workspace, ANSWER_DIR_SEGMENT, ANSWER_SUBDIR);
	const content =
		`# Answers\n\n` +
		`Workspace answer artifacts under \`.zeta/answer/\` (HTML preferred rich answer; Markdown for concise answers and BTW).\n\n` +
		`Root: ${root}\n\n` +
		`${entries.length} file${entries.length === 1 ? "" : "s"} available:\n\n` +
		`${listing}\n`;
	return {
		url: url.href,
		content,
		contentType: "text/markdown",
		size: Buffer.byteLength(content, "utf8"),
		sourcePath: root,
	};
}

export class AnswerProtocolHandler implements ProtocolHandler {
	readonly scheme = "answer";
	readonly spec: SchemeSpec = {
		backing: "file",
		selectors: "lines",
		immutable: false,
		unspilledPages: true,
		pathAuthority: true,
		linkable: true,
		uiLinkable: true,
		singleSlashAlias: true,
		write: {
			via: "handler",
			payload: "text",
			scope: "workspace",
			tier: answerWriteTier,
			maxBytes: ANSWER_HTML_MAX_BYTES,
		},
	};

	promptDoc(host: SchemeHost): string | undefined {
		return host.subagent ? undefined : answerPromptDoc.trim();
	}

	promptReference(): string {
		return answerReferenceDoc.trim();
	}

	async resolve(url: InternalUrl, context?: ResolveContext): Promise<InternalResource> {
		const workspace = requireAnswerWorkspace(context);
		const basename = extractAnswerBasename(url);
		if (!basename) return buildListing(url, workspace);

		const parsed = parseAnswerBasename(basename)!;
		const realPath = await locateAnswerArtifactFile(workspace, basename);
		if (realPath === null) throw new ToolError(`Answer artifact not found: answer://${basename}`);
		const stat = await fs.stat(realPath);
		const maxBytes = parsed.format === "html" ? ANSWER_HTML_MAX_BYTES : ANSWER_MARKDOWN_MAX_BYTES;
		if (stat.size > maxBytes) {
			throw new ToolError(
				`Answer artifact is too large to read as an internal resource (${stat.size} bytes; limit ${maxBytes}): answer://${basename}`,
			);
		}
		const content = await Bun.file(realPath).text();
		return {
			url: url.href,
			content,
			contentType: parsed.format === "markdown" ? "text/markdown" : "text/plain",
			size: Buffer.byteLength(content, "utf8"),
			sourcePath: realPath,
		};
	}

	async locate(url: InternalUrl, context?: ResolveContext, options?: LocateOptions): Promise<string | null> {
		const workspace = requireAnswerWorkspace(context);
		const basename = extractAnswerBasename(url);
		if (!basename) {
			const realWorkspace = await realIfExists(workspace);
			if (realWorkspace === null) return null;
			const root = path.resolve(realWorkspace, ANSWER_DIR_SEGMENT, ANSWER_SUBDIR);
			if (options?.create === true) {
				await ensureCreatableWithinRoot(root, realWorkspace, "answer", url.href);
				const realRoot = await realIfExists(root);
				if (realRoot === null) return root;
				ensureWithinRoot(realRoot, realWorkspace, "answer", url.href);
				return realRoot;
			}
			const realRoot = await realIfExists(root);
			if (realRoot === null) return null;
			ensureWithinRoot(realRoot, realWorkspace, "answer", url.href);
			const stat = await fs.stat(realRoot);
			if (!stat.isDirectory()) throw new ToolError(`answer:// root must be a directory: ${url.href}`);
			return realRoot;
		}
		return locateAnswerArtifactFile(workspace, basename, { create: options?.create === true });
	}

	locateSync(url: InternalUrl, context?: ResolveContext): string | undefined {
		try {
			const workspace = requireAnswerWorkspace(context);
			const basename = extractAnswerBasename(url);
			const root = path.resolve(workspace, ANSWER_DIR_SEGMENT, ANSWER_SUBDIR);
			if (!basename) return root;
			const parsed = parseAnswerBasename(basename)!;
			answerBasename(parsed.slug, parsed.format);
			const target = path.resolve(root, basename);
			ensureWithinRoot(target, root, "answer", url.href);
			return target;
		} catch {
			return undefined;
		}
	}

	async complete(_query?: string, context?: ResolveContext): Promise<UrlCompletion[]> {
		let workspace: string;
		try {
			workspace = requireAnswerWorkspace(context);
		} catch {
			return [];
		}
		try {
			const entries = await listAnswerFiles(workspace);
			return entries.map(entry => ({ value: entry.basename }));
		} catch {
			return [];
		}
	}

	async write(url: InternalUrl, content: string, context?: WriteContext): Promise<InternalWriteResult> {
		const reason = answerWriteRefusal(context?.session);
		if (reason) throw new ToolError(reason);
		const workspace = requireAnswerWorkspace(context);
		const basename = extractAnswerBasename(url);
		if (!basename) {
			throw new ToolError("answer:// write needs a filename: answer://<slug>.html or answer://<slug>.md.");
		}
		const parsed = parseAnswerBasename(basename)!;
		const artifact = await writeAnswerArtifact({
			workspaceRoot: workspace,
			slug: parsed.slug,
			format: parsed.format,
			content,
			source: "agent",
		});
		const label = artifact.format === "html" ? "HTML" : "Markdown";
		return {
			content: [
				{
					type: "text",
					text: `Saved ${label} answer artifact ${artifact.url} (${artifact.size} bytes).`,
				},
			],
			details: { answer: artifact, resolvedPath: artifact.path },
		};
	}
}
