import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import { Settings } from "@linxiraos/zeta/config/settings";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { ChannelSendTool, inferChannelSendMime, MAX_CHANNEL_SEND_FILE_BYTES } from "@linxiraos/zeta/tools/channel-send";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-channel-send-"));
	tempDirs.push(dir);
	return dir;
}

function session(cwd: string, overrides: Partial<ToolSession> = {}): ToolSession {
	return {
		cwd,
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings: Settings.isolated(),
		...overrides,
	};
}

describe("channel_send schema", () => {
	test("requires text and/or file and ties name to file", () => {
		const tool = new ChannelSendTool(session(process.cwd()));
		expect(tool.parameters({}) instanceof type.errors).toBe(true);
		expect(tool.parameters({ name: "report.pdf" }) instanceof type.errors).toBe(true);
		expect(tool.parameters({ text: "hello" }) instanceof type.errors).toBe(false);
		expect(tool.parameters({ file: "report.pdf" }) instanceof type.errors).toBe(false);
		expect(tool.parameters({ file: "report.pdf", name: "renamed.pdf", text: "caption" }) instanceof type.errors).toBe(
			false,
		);
	});
});

describe("ChannelSendTool file execution", () => {
	test("reads a relative file against the session cwd and forwards caption, name and inferred mime", async () => {
		const dir = await tempDir();
		await fs.mkdir(path.join(dir, "nested"));
		await fs.writeFile(path.join(dir, "nested", "report.txt"), "hello file");
		const seen: unknown[] = [];
		const tool = new ChannelSendTool(
			session(dir, {
				channelSend: async opts => {
					seen.push(opts);
				},
			}),
		);

		const result = await tool.execute("call-1", {
			file: "nested/report.txt",
			text: "see attached",
			to: "chat-1",
			instance: "qq-main",
			channel: "qq",
		});
		expect(result.isError).toBeUndefined();
		expect(seen).toHaveLength(1);
		const request = seen[0] as {
			text?: string;
			file?: { data: Uint8Array; name: string; mime?: string };
			to?: string;
			instance?: string;
			channel?: string;
		};
		expect(request).toMatchObject({
			text: "see attached",
			to: "chat-1",
			instance: "qq-main",
			channel: "qq",
		});
		expect(request.file?.name).toBe("report.txt");
		expect(request.file?.mime).toBe("text/plain");
		expect(Buffer.from(request.file!.data).toString("utf8")).toBe("hello file");

		await tool.execute("call-2", { file: "nested/report.txt", name: "renamed.pdf" });
		const second = seen[1] as { file?: { name: string; mime?: string }; text?: string };
		expect(second.text).toBeUndefined();
		expect(second.file?.name).toBe("renamed.pdf");
		expect(second.file?.mime).toBe("application/pdf");

		// A file-only request never adds an empty text field.
		expect("text" in second).toBe(false);
	});

	test("keeps text-only request shape unchanged", async () => {
		const dir = await tempDir();
		const seen: unknown[] = [];
		const tool = new ChannelSendTool(
			session(dir, {
				channelSend: async opts => {
					seen.push(opts);
				},
			}),
		);
		const result = await tool.execute("call-1", { text: "plain message" });
		expect(result.isError).toBeUndefined();
		expect(seen).toEqual([{ text: "plain message" }]);
	});

	test("rejects missing files and directories with clear errors", async () => {
		const dir = await tempDir();
		await fs.mkdir(path.join(dir, "folder"));
		let called = false;
		const tool = new ChannelSendTool(
			session(dir, {
				channelSend: async () => {
					called = true;
				},
			}),
		);

		const missing = await tool.execute("call-1", { file: "missing.txt" });
		expect(missing.isError).toBe(true);
		expect(missing.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("File not found") });

		const directory = await tool.execute("call-2", { file: "folder" });
		expect(directory.isError).toBe(true);
		expect(directory.content[0]).toMatchObject({
			type: "text",
			text: expect.stringContaining("directory"),
		});
		expect(called).toBe(false);
	});

	test("reports unsupported channel file delivery as an error", async () => {
		const dir = await tempDir();
		await fs.writeFile(path.join(dir, "notes.txt"), "body");
		const tool = new ChannelSendTool(
			session(dir, {
				channelSend: async () => {
					throw new Error("Channel instance wechat (wechat) does not support files (unsupported)");
				},
			}),
		);
		const result = await tool.execute("call-1", { file: "notes.txt", channel: "wechat" });
		expect(result.isError).toBe(true);
		expect(result.content[0]).toMatchObject({
			type: "text",
			text: expect.stringContaining("does not support files"),
		});
	});

	test("rejects files larger than the outbound cap before reading them", async () => {
		const dir = await tempDir();
		const largePath = path.join(dir, "large.bin");
		const handle = await fs.open(largePath, "w");
		await handle.truncate(MAX_CHANNEL_SEND_FILE_BYTES + 1);
		await handle.close();
		let called = false;
		const tool = new ChannelSendTool(
			session(dir, {
				channelSend: async () => {
					called = true;
				},
			}),
		);
		const result = await tool.execute("call-1", { file: "large.bin" });
		expect(result.isError).toBe(true);
		expect(result.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("File is too large") });
		expect(called).toBe(false);
	});
});

describe("channel_send mime inference", () => {
	test("maps common extensions and falls back to Bun's file type", () => {
		expect(MAX_CHANNEL_SEND_FILE_BYTES).toBeGreaterThan(0);
		expect(inferChannelSendMime("report.pdf")).toBe("application/pdf");
		expect(inferChannelSendMime("photo.PNG")).toBe("image/png");
		expect(inferChannelSendMime("notes.txt")).toBe("text/plain");
		expect(inferChannelSendMime("archive.unknown")).toBe("application/octet-stream");
	});
});
