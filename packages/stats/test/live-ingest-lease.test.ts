import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { getStatsDbPath } from "@linxiraos/pi-utils";
import { StatsLive } from "@linxiraos/pi-stats/live";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("@pi-stats-live-lease-");

const leasePath = () => `${getStatsDbPath()}.ingest-owner.json`;

afterEach(() => {
	try {
		fs.rmSync(leasePath(), { force: true });
	} catch {
		// temp cleanup is best-effort
	}
});

describe("StatsLive ingest lease", () => {
	it("holds the single-writer lease while running and releases it on stop", () => {
		const live = new StatsLive();
		live.start();
		try {
			const lease = JSON.parse(fs.readFileSync(leasePath(), "utf8")) as { pid: number };
			expect(lease.pid).toBe(process.pid);
		} finally {
			live.stop();
		}
		expect(fs.existsSync(leasePath())).toBe(false);
	});

	it("does not start a second writer while another live process owns the lease", async () => {
		const holder = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
			stdin: "ignore",
			stdout: "ignore",
			stderr: "ignore",
		});
		try {
			fs.mkdirSync(path.dirname(leasePath()), { recursive: true });
			fs.writeFileSync(leasePath(), JSON.stringify({ pid: holder.pid, startedAt: new Date().toISOString() }));
			const live = new StatsLive();
			live.start();
			await Bun.sleep(50);
			expect(live.status().sync.lastSyncedAt).toBeNull();
			expect(JSON.parse(fs.readFileSync(leasePath(), "utf8")).pid).toBe(holder.pid);
			live.stop();
			// Stopping a non-owner must not remove the other process's lease.
			expect(JSON.parse(fs.readFileSync(leasePath(), "utf8")).pid).toBe(holder.pid);
		} finally {
			holder.kill();
			await holder.exited.catch(() => {});
		}
	});
});
