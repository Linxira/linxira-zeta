/**
 * Side-effect module imported before `cli.ts` by the standalone `zeta` entry.
 * Static import evaluation runs this first, so `cli.ts`'s module-level guard
 * sees the marker and skips booting a second CLI entry; the wrapper then calls
 * `runCliEntry` synchronously without a top-level await.
 *
 * The synchronous call is required for worker threads: Bun flushes a worker's
 * initial message buffer when the entry module finishes evaluating, and the
 * stats worker's early-message buffer is installed in the synchronous prefix
 * of `runWorkerEntrypoint`. A top-level `await import("./cli")` yielded before
 * that prefix and dropped the first ping/parse message, leaving the worker
 * silent until the 10-minute timeout.
 */
import { standaloneEntryGlobal } from "./standalone-entry";

standaloneEntryGlobal().__zetaStandaloneEntry = true;
