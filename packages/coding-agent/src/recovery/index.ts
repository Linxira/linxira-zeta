/**
 * Safe Mode recovery surface: bounded backup points, plugin quarantine,
 * transactional restore, and redacted diagnostics for user-launched repair.
 */
export {
	createRecoveryPoint,
	quarantinePlugin,
	restoreRecoveryPoint,
	type CreateRecoveryPointOptions,
	type CreateRecoveryPointResult,
	type QuarantinePluginOptions,
	type QuarantinePluginResult,
	type RestoreRecoveryPointOptions,
	type RestoreRecoveryPointResult,
} from "./backup";
export {
	collectDiagnostics,
	createDiagnosticsBundle,
	type DiagnosticsBundle,
	type DiagnosticsBundleOptions,
	type DiagnosticsReport,
} from "./diagnostics";
export { listRecoveryPoints, RecoveryError, type RecoveryManifest, type RecoveryPointSummary } from "./manifest";
export { resolveRecoveryPaths, type RecoveryPaths } from "./paths";
export { redactValue, type RedactionOptions } from "./redact";
