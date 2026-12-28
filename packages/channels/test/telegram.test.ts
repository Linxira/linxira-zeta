import { describe, expect, test } from "bun:test";
import { TelegramChannel } from "../src/telegram";

describe("TelegramChannel sendFile", () => {
	test("posts a multipart sendDocument with filename, mime and optional caption", async () => {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const customFetch = (async (input: unknown, init?: RequestInit) => {
			calls.push({ url: String(input), ...(init ? { init } : {}) });
			return new Response(JSON.stringify({ ok: true, result: {} }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as unknown as typeof globalThis.fetch;
		const channel = new TelegramChannel({
			botToken: "123:abc",
			onMessage: () => {},
			customFetch,
		});
		expect(channel.capabilities.supportsFiles).toBe(true);

		await channel.sendFile(
			"42",
			{ data: new Uint8Array([1, 2, 3]), name: "report.pdf", mime: "application/pdf" },
			"see attached",
		);

		expect(calls).toHaveLength(1);
		expect(calls[0]!.url).toBe("https://api.telegram.org/bot123:abc/sendDocument");
		expect(calls[0]!.init?.method).toBe("POST");
		const form = calls[0]!.init?.body;
		expect(form).toBeInstanceOf(FormData);
		const body = form as FormData;
		expect(body.get("chat_id")).toBe("42");
		expect(body.get("caption")).toBe("see attached");
		const document = body.get("document");
		expect(document).toBeInstanceOf(File);
		const file = document as File;
		expect(file.name).toBe("report.pdf");
		expect(file.type).toBe("application/pdf");
		expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual([1, 2, 3]);
	});

	test("sends a document without a caption and surfaces platform errors", async () => {
		let status = 200;
		const calls: Array<RequestInit | undefined> = [];
		const customFetch = (async (_input: unknown, init?: RequestInit) => {
			calls.push(init);
			return new Response(status === 200 ? "{}" : "bad document", { status });
		}) as unknown as typeof globalThis.fetch;
		const channel = new TelegramChannel({
			botToken: "123:abc",
			onMessage: () => {},
			customFetch,
		});

		await channel.sendFile("42", { data: new Uint8Array([9]), name: "notes.txt" });
		const firstForm = calls[0]?.body as FormData;
		expect(firstForm.get("caption")).toBeNull();
		expect((firstForm.get("document") as File).type).toBe("application/octet-stream");

		status = 400;
		await expect(channel.sendFile("42", { data: new Uint8Array([9]), name: "notes.txt" })).rejects.toThrow(
			/Telegram sendDocument failed \(HTTP 400\)/,
		);
	});
});
