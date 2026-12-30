#!/usr/bin/env bun
/**
 * `zeta` bin entry: always a standalone local process, never a backend client.
 *
 * The npm shim runs `bun .../dist/cli-standalone.js`, so `process.argv[1]` no
 * longer names the bin. Bind the invocation name here instead of guessing it
 * from the bundle path.
 *
 * Both imports are static and ordered: `standalone-flag` sets the marker before
 * `cli.ts` evaluates, so `cli.ts`'s module-level guard does not boot a second
 * entry. `runCliEntry` then runs synchronously (no top-level await), which is
 * what lets a worker thread install its early-message buffer before Bun flushes
 * the worker's initial message.
 */
import "./cli/standalone-flag";
import { runCliEntry } from "./cli";

runCliEntry(process.argv.slice(2), "zeta");
