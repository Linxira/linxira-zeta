/**
 * Workspace-backed answer artifacts for full agent answers and completed `/btw` turns.
 *
 * Files live under `<workspace>/.zeta/answer/<slug>.{html,md}` — never in `~/.zeta`
 * or the session's `local://` artifacts root. Writes validate format content (HTML
 * through the shared offline-safe gate; Markdown bounded) and publish atomically
 * through a temp sibling. The returned {@link AnswerArtifact} is the host/TUI
 * contract; tool-result details carry it as `answer` / `answers`.
 */
import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent, isEnotdir, isRecord, logger } from "@linxiraos/pi-utils";
import { OFFLINE_HTML_CSP, OFFLINE_HTML_MAX_BYTES, validateOfflineHtml } from "../html/offline-html";
import { containedRealPath, ensureCreatableWithinRoot, ensureWithinRoot } from "../internal-urls/filesystem-resource";
import { ToolError } from "../tools/tool-errors";
import { writeFileAtomically } from "../utils/atomic-file";

export type AnswerArtifactFormat = "html" | "markdown";
export type AnswerArtifactSource = "agent" | "btw";

/** Metadata for one persisted answer artifact, shared by tool results and BTW hooks. */
export interface AnswerArtifact {
	/** Canonical internal URL (`answer://<slug>.html` or `answer://<slug>.md`). */
	readonly url: string;
	/** Absolute real path under `<workspace>/.zeta/answer/`. */
	readonly path: string;
	readonly format: AnswerArtifactFormat;
	/** Optional display title (HTML `<title>` or a BTW topic title). */
	readonly title?: string;
	/** Optional originating question for BTW answer artifacts. */
	readonly question?: string;
	readonly source: AnswerArtifactSource;
	/** Creation/persist time, epoch milliseconds. */
	readonly createdAt: number;
	/** UTF-8 byte length of the final written content (HTML includes the injected CSP). */
	readonly size: number;
	/** Strict CSP applied to HTML artifacts. */
	readonly csp?: string;
}

/**
 * Path-free subset of {@link AnswerArtifact} for wire frames and Pages snapshots:
 * the workspace file stays on the host, while a remote client gets the `answer://`
 * URL it can fetch through the workspace answer API route.
 */
export interface AnswerArtifactSummary {
	/** Canonical internal URL (`answer://<slug>.html` or `answer://<slug>.md`). */
	readonly url: string;
	readonly format: AnswerArtifactFormat;
	/** Optional display title (HTML `<title>` or a BTW topic title). */
	readonly title?: string;
	/** Optional originating question for BTW answer artifacts. */
	readonly question?: string;
	readonly source: AnswerArtifactSource;
	/** Creation/persist time, epoch milliseconds. */
	readonly createdAt: number;
	/** UTF-8 byte length of the final written content. */
	readonly size: number;
}

/** The path-free wire/Pages form of an artifact. */
export function answerArtifactSummary(artifact: AnswerArtifact): AnswerArtifactSummary {
	return {
		url: artifact.url,
		format: artifact.format,
		...(artifact.title === undefined ? {} : { title: artifact.title }),
		...(artifact.question === undefined ? {} : { question: artifact.question }),
		source: artifact.source,
		createdAt: artifact.createdAt,
		size: artifact.size,
	};
}

/** Structural check for a path-free answer artifact summary (RPC/Pages payloads). */
export function isAnswerArtifactSummary(value: unknown): value is AnswerArtifactSummary {
	if (!isRecord(value)) return false;
	return (
		typeof value.url === "string" &&
		value.url.startsWith("answer://") &&
		(value.format === "html" || value.format === "markdown") &&
		(value.source === "agent" || value.source === "btw") &&
		typeof value.createdAt === "number" &&
		typeof value.size === "number"
	);
}

/** Event-bus channel and event type hosts can subscribe to for BTW answer artifacts. */
export const ANSWER_ARTIFACT_EVENT_CHANNEL = "answer_artifact";

/** Payload hosts consume when an answer artifact is produced outside a tool result (BTW). */
export interface AnswerArtifactEvent {
	readonly type: typeof ANSWER_ARTIFACT_EVENT_CHANNEL;
	readonly artifact: AnswerArtifact;
}

export type AnswerArtifactHook = (event: AnswerArtifactEvent) => void;

export const ANSWER_DIR_SEGMENT = ".zeta";
export const ANSWER_SUBDIR = "answer";
export const ANSWER_HTML_MAX_BYTES = OFFLINE_HTML_MAX_BYTES;
export const ANSWER_MARKDOWN_MAX_BYTES = 1024 * 1024;
export const ANSWER_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const ANSWER_BASENAME_PATTERN = /^([a-z0-9][a-z0-9-]{0,63})\.(html|md)$/;

export function parseAnswerBasename(basename: string): { slug: string; format: AnswerArtifactFormat } | undefined {
	const match = ANSWER_BASENAME_PATTERN.exec(basename);
	if (!match) return undefined;
	return { slug: match[1]!, format: match[2] === "html" ? "html" : "markdown" };
}

export function answerBasename(slug: string, format: AnswerArtifactFormat): string {
	if (!ANSWER_SLUG_PATTERN.test(slug)) {
		throw new ToolError(
			"answer:// filename must be a lowercase kebab-case basename ending in .html or .md (no paths or traversal).",
		);
	}
	return `${slug}.${format === "html" ? "html" : "md"}`;
}

/** Lowercase kebab-case slug safe for an answer filename. */
export function sanitizeAnswerSlug(input: string, fallback = "answer"): string {
	const slug = input
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return slug || fallback;
}

/**
 * Deterministic slug for a BTW turn: one file per topic turn, so retries/resume/rebuild
 * overwrite the same artifact and follow-ups get their own file without duplicates.
 */
export function btwAnswerSlug(topicId: string, turnIndex: number): string {
	const hash = new Bun.CryptoHasher("sha256").update(topicId).digest("hex").slice(0, 8);
	const suffix = turnIndex > 0 ? `-${turnIndex}` : "";
	const stemBudget = Math.max(1, 64 - "btw-".length - 1 - hash.length - suffix.length);
	const stem = sanitizeAnswerSlug(topicId, "topic").slice(0, stemBudget);
	return `btw-${stem}-${hash}${suffix}`;
}

/** Validate and finalize answer content for its format (HTML gets the offline gate + CSP). */
export function prepareAnswerContent(format: AnswerArtifactFormat, content: string): string {
	if (format === "html") {
		let safeHtml: string;
		try {
			safeHtml = validateOfflineHtml(content, "answer");
		} catch (error) {
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}
		const bytes = Buffer.byteLength(safeHtml, "utf8");
		if (bytes > ANSWER_HTML_MAX_BYTES) {
			throw new ToolError(`answer html exceeds the ${ANSWER_HTML_MAX_BYTES} byte limit.`);
		}
		return safeHtml;
	}
	if (content.trim().length === 0) throw new ToolError("answer Markdown must not be empty.");
	if (content.includes("\u0000")) throw new ToolError("answer Markdown contains a NUL byte.");
	const bytes = Buffer.byteLength(content, "utf8");
	if (bytes > ANSWER_MARKDOWN_MAX_BYTES) {
		throw new ToolError(`answer Markdown exceeds the ${ANSWER_MARKDOWN_MAX_BYTES} byte limit.`);
	}
	return content;
}

export interface WriteAnswerArtifactOptions {
	/** Session workspace root (primary cwd); artifacts land in its `.zeta/answer/`. */
	workspaceRoot: string;
	/** Lowercase kebab-case slug; the extension follows `format`. */
	slug: string;
	format: AnswerArtifactFormat;
	content: string;
	source: AnswerArtifactSource;
	title?: string;
	question?: string;
	createdAt?: number;
}

function cleanOptional(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

/** Validate, atomically write, and return metadata for one workspace answer artifact. */
export async function writeAnswerArtifact(options: WriteAnswerArtifactOptions): Promise<AnswerArtifact> {
	if (!options.workspaceRoot || options.workspaceRoot.trim() === "") {
		throw new ToolError("answer:// requires an active workspace directory (session cwd).");
	}
	const basename = answerBasename(options.slug, options.format);
	const url = `answer://${basename}`;
	const content = prepareAnswerContent(options.format, options.content);

	let workspace: string;
	try {
		workspace = await fs.realpath(path.resolve(options.workspaceRoot));
		if (!(await fs.stat(workspace)).isDirectory()) {
			throw new ToolError("answer:// workspace path is not a directory.");
		}
	} catch (error) {
		if (error instanceof ToolError) throw error;
		if (isEnoent(error)) throw new ToolError("answer:// workspace directory does not exist.");
		throw error;
	}
	const root = path.resolve(workspace, ANSWER_DIR_SEGMENT, ANSWER_SUBDIR);
	await ensureCreatableWithinRoot(root, workspace, "answer", url);
	await fs.mkdir(root, { recursive: true });
	const realRoot = await fs.realpath(root);
	ensureWithinRoot(realRoot, workspace, "answer", url);

	const target = path.resolve(realRoot, basename);
	await ensureCreatableWithinRoot(target, realRoot, "answer", url);
	let existing: Stats | undefined;
	try {
		existing = await fs.lstat(target);
	} catch (error) {
		if (!isEnoent(error)) throw error;
	}
	if (existing && !existing.isFile()) {
		throw new ToolError(`answer:// target must be a regular file: ${url}`);
	}

	await writeFileAtomically(target, content, 0o644);
	const realTarget = await fs.realpath(target);
	ensureWithinRoot(realTarget, realRoot, "answer", url);
	const size = Buffer.byteLength(content, "utf8");
	const title = cleanOptional(options.title);
	const question = cleanOptional(options.question);
	return {
		url,
		path: realTarget,
		format: options.format,
		...(title === undefined ? {} : { title }),
		...(question === undefined ? {} : { question }),
		source: options.source,
		createdAt: options.createdAt ?? Date.now(),
		size,
		...(options.format === "html" ? { csp: OFFLINE_HTML_CSP } : {}),
	};
}

export interface AnswerFileEntry {
	readonly basename: string;
	readonly url: string;
	readonly path: string;
	readonly format: AnswerArtifactFormat;
	readonly size: number;
	readonly mtimeMs: number;
}

/** Existing answer artifacts for a workspace, newest first; missing root → []. */
export async function listAnswerFiles(workspaceRoot: string): Promise<AnswerFileEntry[]> {
	if (!workspaceRoot || workspaceRoot.trim() === "") return [];
	let workspace: string;
	try {
		workspace = await fs.realpath(path.resolve(workspaceRoot));
	} catch (error) {
		if (isEnoent(error)) return [];
		throw error;
	}
	const root = path.resolve(workspace, ANSWER_DIR_SEGMENT, ANSWER_SUBDIR);
	let rootStat: Stats;
	try {
		rootStat = await fs.lstat(root);
	} catch (error) {
		if (isEnoent(error) || isEnotdir(error)) return [];
		throw error;
	}
	if (!rootStat.isDirectory() && !rootStat.isSymbolicLink()) return [];
	const realRoot = await fs.realpath(root);
	ensureWithinRoot(realRoot, workspace, "answer", "answer://");
	const entries = await fs.readdir(realRoot, { withFileTypes: true });
	const files: AnswerFileEntry[] = [];
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		const parsed = parseAnswerBasename(entry.name);
		if (!parsed) continue;
		const filePath = path.join(realRoot, entry.name);
		let stat: Stats;
		try {
			stat = await fs.stat(filePath);
		} catch (error) {
			if (isEnoent(error)) continue;
			throw error;
		}
		if (!stat.isFile()) continue;
		files.push({
			basename: entry.name,
			url: `answer://${entry.name}`,
			path: filePath,
			format: parsed.format,
			size: stat.size,
			mtimeMs: stat.mtimeMs,
		});
	}
	return files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.basename.localeCompare(b.basename));
}

/** Locate one answer file with realpath containment; null when missing (or missing root without `create`). */
export async function locateAnswerArtifactFile(
	workspaceRoot: string,
	basename: string,
	options: { create?: boolean } = {},
): Promise<string | null> {
	const parsed = parseAnswerBasename(basename);
	if (!parsed) {
		throw new ToolError(
			"answer:// filename must be a lowercase kebab-case basename ending in .html or .md (no paths or traversal).",
		);
	}
	const url = `answer://${basename}`;
	let workspace: string;
	try {
		workspace = await fs.realpath(path.resolve(workspaceRoot));
	} catch (error) {
		if (isEnoent(error)) return null;
		throw error;
	}
	const root = path.resolve(workspace, ANSWER_DIR_SEGMENT, ANSWER_SUBDIR);
	if (options.create) {
		await ensureCreatableWithinRoot(root, workspace, "answer", url);
		let realRoot: string | undefined;
		try {
			realRoot = await fs.realpath(root);
		} catch (error) {
			if (!isEnoent(error)) throw error;
		}
		if (realRoot === undefined) return path.resolve(root, basename);
		ensureWithinRoot(realRoot, workspace, "answer", url);
		const target = path.resolve(realRoot, basename);
		await ensureCreatableWithinRoot(target, realRoot, "answer", url);
		return target;
	}
	let realRoot: string;
	try {
		realRoot = await fs.realpath(root);
	} catch (error) {
		if (isEnoent(error) || isEnotdir(error)) return null;
		throw error;
	}
	ensureWithinRoot(realRoot, workspace, "answer", url);
	const target = path.resolve(realRoot, basename);
	const realTarget = await containedRealPath(target, realRoot, "answer", url);
	if (realTarget === undefined) return null;
	const stat = await fs.stat(realTarget);
	if (!stat.isFile()) throw new ToolError(`answer:// must resolve to a file: ${url}`);
	return realTarget;
}

export function isAnswerArtifact(value: unknown): value is AnswerArtifact {
	if (!isRecord(value)) return false;
	return (
		typeof value.url === "string" &&
		value.url.startsWith("answer://") &&
		typeof value.path === "string" &&
		path.isAbsolute(value.path) &&
		(value.format === "html" || value.format === "markdown") &&
		(value.source === "agent" || value.source === "btw") &&
		typeof value.createdAt === "number" &&
		typeof value.size === "number"
	);
}

/** The artifact of an `answer_artifact` event payload, or undefined for any other shape. */
export function answerArtifactFromEvent(event: unknown): AnswerArtifact | undefined {
	if (!isRecord(event) || event.type !== ANSWER_ARTIFACT_EVENT_CHANNEL) return undefined;
	return isAnswerArtifact(event.artifact) ? event.artifact : undefined;
}

/**
 * Answer artifacts a tool result carries: `details.answer` (direct write) and/or
 * `details.answers` (bash redirects, eval bridged writes). Hosts/TUI use this for auto-open.
 */
export function answerArtifactsFromToolDetails(details: unknown): AnswerArtifact[] {
	if (!isRecord(details)) return [];
	const seen = new Set<string>();
	const artifacts: AnswerArtifact[] = [];
	const push = (artifact: unknown): void => {
		if (!isAnswerArtifact(artifact) || seen.has(artifact.url)) return;
		seen.add(artifact.url);
		artifacts.push(artifact);
	};
	push(details.answer);
	if (Array.isArray(details.answers)) {
		for (const item of details.answers) push(item);
	}
	return artifacts;
}

export interface PersistBtwAnswerArtifactOptions {
	workspaceRoot: string | undefined;
	topicId: string;
	/** Zero-based turn index within the topic. */
	turnIndex: number;
	question: string;
	answer: string;
	title?: string;
	onAnswerArtifact?: AnswerArtifactHook;
}

/**
 * Persist one completed BTW answer as a Markdown workspace artifact. Deterministic
 * per topic/turn so resume/rebuild/follow-up overwrites in place instead of duplicating.
 * Failures are logged and never lose the in-memory answer.
 */
export async function persistBtwAnswerArtifact(
	options: PersistBtwAnswerArtifactOptions,
): Promise<AnswerArtifact | undefined> {
	if (options.answer.trim().length === 0) return undefined;
	if (!options.workspaceRoot || options.workspaceRoot.trim() === "") {
		logger.warn("BTW answer artifact skipped: session has no workspace directory");
		return undefined;
	}
	try {
		const artifact = await writeAnswerArtifact({
			workspaceRoot: options.workspaceRoot,
			slug: btwAnswerSlug(options.topicId, Math.max(0, Math.trunc(options.turnIndex))),
			format: "markdown",
			content: options.answer,
			source: "btw",
			title: options.title,
			question: options.question,
		});
		options.onAnswerArtifact?.({ type: "answer_artifact", artifact });
		return artifact;
	} catch (error) {
		logger.warn("BTW answer artifact could not be saved", {
			error: error instanceof Error ? error.message : String(error),
		});
		return undefined;
	}
}
