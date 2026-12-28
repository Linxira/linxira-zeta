/**
 * channel_send — agent-initiated push to an IM channel.
 *
 * The agent decides which information is worth forwarding; working tool
 * output (read/write/bash/…) is NOT automatically sent. Available only in a
 * session hosted by `zetacode serve` when the serve process runs a channel
 * runtime (`serve --channels` or an enabled web.yml instance). Standalone
 * `zeta`/`zetacode` sessions never host IM adapters.
 */

import * as fs from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import * as path from "node:path";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { DEFAULT_MAX_ATTACHMENT_BYTES } from "@linxiraos/pi-channels";
import { type } from "@linxiraos/zeta-schema";
import type { ChannelSendFile, ChannelSendRequest } from "../channels/channel-send-target";
import channelSendDescription from "../prompts/tools/channel-send.md" with { type: "text" };
import { channelSendAllowed, HOST_GRANT_EXTERNAL_SEND } from "../host-grants";
import type { ToolSession } from "./index";

/** Outbound file cap shared with the channel runtime's inbound attachment limit. */
export const MAX_CHANNEL_SEND_FILE_BYTES = DEFAULT_MAX_ATTACHMENT_BYTES;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
	".txt": "text/plain",
	".md": "text/markdown",
	".json": "application/json",
	".csv": "text/csv",
	".pdf": "application/pdf",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".svg": "image/svg+xml",
	".zip": "application/zip",
	".gz": "application/gzip",
	".tar": "application/x-tar",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".mp4": "video/mp4",
	".doc": "application/msword",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xls": "application/vnd.ms-excel",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".ppt": "application/vnd.ms-powerpoint",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".html": "text/html",
	".css": "text/css",
	".js": "text/javascript",
	".ts": "text/typescript",
	".xml": "application/xml",
	".yaml": "application/yaml",
	".yml": "application/yaml",
};

/** Best-effort MIME inference from the final attachment filename. */
export function inferChannelSendMime(name: string): string | undefined {
	const known = MIME_BY_EXTENSION[path.extname(name).toLowerCase()];
	if (known) return known;
	const type = Bun.file(name).type;
	if (!type) return undefined;
	const normalized = type.split(";")[0]?.trim() ?? "";
	return normalized === "" ? undefined : normalized;
}

async function readOutboundFile(cwd: string, filePath: string, name?: string): Promise<ChannelSendFile> {
	const absolute = path.resolve(cwd, filePath);
	let handle: FileHandle;
	try {
		handle = await fs.open(absolute, "r");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | undefined)?.code;
		if (code === "ENOENT" || code === "ENOTDIR") throw new Error(`File not found: ${filePath}`);
		if (code === "EISDIR") throw new Error(`Path is a directory, not a file: ${filePath}`);
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(`Cannot read file "${filePath}": ${detail}`);
	}
	try {
		const stats = await handle.stat();
		if (stats.isDirectory()) throw new Error(`Path is a directory, not a file: ${filePath}`);
		if (!stats.isFile()) throw new Error(`Path is not a regular file: ${filePath}`);
		if (stats.size > MAX_CHANNEL_SEND_FILE_BYTES) {
			throw new Error(
				`File is too large: ${filePath} (${stats.size} bytes; limit is ${MAX_CHANNEL_SEND_FILE_BYTES} bytes)`,
			);
		}
		const bytes = await handle.readFile();
		if (bytes.byteLength > MAX_CHANNEL_SEND_FILE_BYTES) {
			throw new Error(
				`File is too large: ${filePath} (${bytes.byteLength} bytes; limit is ${MAX_CHANNEL_SEND_FILE_BYTES} bytes)`,
			);
		}
		const filename = name ?? path.basename(absolute);
		const mime = inferChannelSendMime(filename);
		return { data: bytes, name: filename, ...(mime ? { mime } : {}) };
	} finally {
		await handle.close().catch(() => {});
	}
}

const channelSendSchema = type({
	"text?": type("string > 0").describe("Text to send to the IM channel; caption when a file is attached."),
	"file?": type("string > 0").describe(
		"Local path of a file to send; relative paths resolve against the session cwd.",
	),
	"name?": type("string > 0").describe("Attachment filename shown to the recipient; defaults to the basename."),
	"to?": type("string").describe(
		"Target peer identifier (user/group id). Defaults to the current turn's origin chat.",
	),
	"instance?": type("string").describe(
		"Exact channel instance id. Use it to pick one of several bots on the same platform; defaults to the current turn's origin instance.",
	),
	"channel?": type("'wechat' | 'feishu' | 'telegram' | 'discord' | 'qq' | 'slack'").describe(
		"Platform to use. Defaults to the current turn's origin platform.",
	),
}).narrow((p, ctx) => {
	if (p.text === undefined && p.file === undefined) return ctx.mustBe('used with "text" and/or "file"');
	if (p.name !== undefined && p.file === undefined) return ctx.mustBe('used with "file" when "name" is set');
	return true;
});

export type ChannelSendParams = typeof channelSendSchema.infer;

export class ChannelSendTool implements AgentTool<typeof channelSendSchema> {
	readonly name = "channel_send";
	readonly approval = "write" as const;
	readonly label = "Channel Send";
	readonly summary =
		"Send a message or file to the remote user through the IM channel (WeChat/Feishu/Telegram/Discord/QQ/Slack)";
	readonly description = channelSendDescription;
	readonly parameters = channelSendSchema;
	readonly strict = true;
	readonly loadMode = "discoverable";

	constructor(private readonly session: ToolSession) {}

	async execute(_id: string, params: ChannelSendParams): Promise<AgentToolResult> {
		if (!channelSendAllowed(this.session)) {
			return {
				content: [
					{
						type: "text",
						text: `channel_send requires the explicit Host grant "${HOST_GRANT_EXTERNAL_SEND}"; the preset's required grants never grant themselves.`,
					},
				],
				isError: true,
			};
		}
		const send = this.session.channelSend;
		if (!send) {
			return {
				content: [
					{
						type: "text",
						text: "channel_send is not available in this session (CLI mode or no channel runtime).",
					},
				],
				isError: true,
			};
		}
		try {
			const request: ChannelSendRequest = {
				...(params.text !== undefined ? { text: params.text } : {}),
				...(params.file !== undefined
					? { file: await readOutboundFile(this.session.cwd, params.file, params.name) }
					: {}),
				...(params.to !== undefined ? { to: params.to } : {}),
				...(params.instance !== undefined ? { instance: params.instance } : {}),
				...(params.channel !== undefined ? { channel: params.channel } : {}),
			};
			await send(request);
			return { content: [{ type: "text", text: "Sent." }] };
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return { content: [{ type: "text", text: `channel_send failed: ${msg}` }], isError: true };
		}
	}
}
