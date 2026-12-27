/**
 * External-agent consent and audit (ADR-0214). Detection never grants
 * permission. The owner can answer Deny / Allow once / Always allow; only
 * Always allow is persisted (and revocable), and every answer is audited.
 */
import type { Settings } from "../config/settings";
import { externalAgentIdFromSelector, getExternalAgentEntry, type ExternalAgentCatalogEntry } from "./catalog";
import {
	cfgExternalAgentAudit,
	cfgExternalAgentConsent,
	cfgExternalAgentDefaults,
	cfgExternalAgentsEnabled,
} from "./settings";

function resolveAgentEntry(agentId: string): ExternalAgentCatalogEntry | undefined {
	const id = externalAgentIdFromSelector(agentId);
	return id ? getExternalAgentEntry(id) : undefined;
}

export type ExternalAgentConsentDecision = "deny" | "allow_once" | "always_allow";

export interface ExternalAgentConsentRecord {
	readonly decision: "always" | "deny";
	readonly at?: string;
	readonly by?: string;
}

export interface ExternalAgentAuditEntry {
	readonly agentId: string;
	readonly decision: ExternalAgentConsentDecision | "revoke";
	readonly at: string;
	readonly by: string;
}

export interface ExternalAgentAuthorizeRequest {
	readonly decision?: ExternalAgentConsentDecision;
	readonly actor?: string;
	readonly at?: string;
}

export interface ExternalAgentAuthorization {
	readonly allowed: boolean;
	/** `once` is valid for this request only and never persisted. */
	readonly mode: "once" | "always" | "deny" | "unset";
	readonly agentId: string;
	readonly reason?: string;
}

export interface ExternalAgentDefaultConfig {
	readonly model?: string;
	readonly authMethod?: string;
	readonly cwdPolicy?: "session" | "workspace";
	/** Extra private env references: envVar → `auth:<provider>` (never a literal secret). */
	readonly envRefs?: Readonly<Record<string, string>>;
}

function consentMap(settings: Settings): Record<string, unknown> {
	const value = cfgExternalAgentConsent.get(settings) as unknown;
	return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

function auditList(settings: Settings): ExternalAgentAuditEntry[] {
	const value = cfgExternalAgentAudit.get(settings) as unknown;
	return Array.isArray(value) ? [...(value as ExternalAgentAuditEntry[])] : [];
}

function parseConsentRecord(value: unknown): ExternalAgentConsentRecord | undefined {
	if (value === "always" || value === "deny") return { decision: value };
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const record = value as Record<string, unknown>;
	if (record.decision !== "always" && record.decision !== "deny") return undefined;
	return {
		decision: record.decision,
		...(typeof record.at === "string" ? { at: record.at } : {}),
		...(typeof record.by === "string" ? { by: record.by } : {}),
	};
}

/** Current persisted consent for one agent, if any. Allow-once decisions are never stored. */
export function externalAgentConsent(settings: Settings, agentId: string): ExternalAgentConsentRecord | undefined {
	const entry = resolveAgentEntry(agentId);
	const key = entry?.id ?? agentId;
	return parseConsentRecord(consentMap(settings)[key]);
}

function appendAudit(settings: Settings, entry: ExternalAgentAuditEntry): void {
	const next = [...auditList(settings), entry].slice(-500);
	cfgExternalAgentAudit.set(settings, next);
}

/**
 * Decide whether an external agent may start. Without an explicit decision,
 * only a persisted `Always allow` grants launch; `Allow once` grants this
 * call only; `Deny` persists a denial and is audited.
 */
export function authorizeExternalAgentLaunch(
	settings: Settings,
	agentId: string,
	request: ExternalAgentAuthorizeRequest = {},
): ExternalAgentAuthorization {
	const entry = resolveAgentEntry(agentId);
	if (!entry) {
		return { allowed: false, mode: "deny", agentId, reason: `Unknown external agent "${agentId}"` };
	}
	const id = entry.id;
	const at = request.at ?? new Date().toISOString();
	const by = request.actor ?? "user";
	if (!cfgExternalAgentsEnabled.get(settings)) {
		return {
			allowed: false,
			mode: "deny",
			agentId: id,
			reason: "External agents are disabled in settings (externalAgents.enabled).",
		};
	}
	if (request.decision === "deny") {
		const map = consentMap(settings);
		map[id] = { decision: "deny", at, by } satisfies ExternalAgentConsentRecord;
		cfgExternalAgentConsent.set(settings, map);
		appendAudit(settings, { agentId: id, decision: "deny", at, by });
		return { allowed: false, mode: "deny", agentId: id, reason: `${entry.name} launch denied by ${by}.` };
	}
	if (request.decision === "allow_once") {
		appendAudit(settings, { agentId: id, decision: "allow_once", at, by });
		return { allowed: true, mode: "once", agentId: id };
	}
	if (request.decision === "always_allow") {
		const map = consentMap(settings);
		map[id] = { decision: "always", at, by } satisfies ExternalAgentConsentRecord;
		cfgExternalAgentConsent.set(settings, map);
		appendAudit(settings, { agentId: id, decision: "always_allow", at, by });
		return { allowed: true, mode: "always", agentId: id };
	}
	const current = externalAgentConsent(settings, id);
	if (current?.decision === "always") return { allowed: true, mode: "always", agentId: id };
	if (current?.decision === "deny") {
		return { allowed: false, mode: "deny", agentId: id, reason: `${entry.name} launch was denied in settings.` };
	}
	return {
		allowed: false,
		mode: "unset",
		agentId: id,
		reason:
			`${entry.name} has no explicit launch consent. The AI may start it only after the user chooses ` +
			"Allow once or Always allow (Settings → External Agents), and every choice is audited.",
	};
}

/** Convenience: persist an Always-allow grant. */
export function grantExternalAgentAlways(
	settings: Settings,
	agentId: string,
	actor = "user",
	at?: string,
): ExternalAgentAuthorization {
	return authorizeExternalAgentLaunch(settings, agentId, { decision: "always_allow", actor, ...(at ? { at } : {}) });
}

/** Revoke a persisted grant/denial; audited and immediately effective. */
export function revokeExternalAgentConsent(
	settings: Settings,
	agentId: string,
	actor = "user",
	at = new Date().toISOString(),
): boolean {
	const entry = resolveAgentEntry(agentId);
	if (!entry) return false;
	const map = consentMap(settings);
	const changed = Object.hasOwn(map, entry.id);
	delete map[entry.id];
	cfgExternalAgentConsent.set(settings, map);
	appendAudit(settings, { agentId: entry.id, decision: "revoke", at, by: actor });
	return changed;
}

/** Audit entries for one agent (or all), oldest first. */
export function externalAgentAuditLog(settings: Settings, agentId?: string): ExternalAgentAuditEntry[] {
	const list = auditList(settings);
	if (!agentId) return list;
	const id = resolveAgentEntry(agentId)?.id ?? agentId;
	return list.filter(entry => entry.agentId === id);
}

export function externalAgentDefaultConfig(settings: Settings, agentId: string): ExternalAgentDefaultConfig {
	const id = resolveAgentEntry(agentId)?.id ?? agentId;
	const raw = cfgExternalAgentDefaults.get(settings) as unknown;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const value = (raw as Record<string, unknown>)[id];
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const record = value as Record<string, unknown>;
	const envRefsRecord =
		record.envRefs && typeof record.envRefs === "object" && !Array.isArray(record.envRefs)
			? record.envRefs
			: undefined;
	const envRefs: Record<string, string> = {};
	if (envRefsRecord && typeof envRefsRecord === "object") {
		for (const [key, ref] of Object.entries(envRefsRecord)) {
			if (typeof ref === "string") envRefs[key] = ref;
		}
	}
	return {
		...(typeof record.model === "string" ? { model: record.model } : {}),
		...(typeof record.authMethod === "string" ? { authMethod: record.authMethod } : {}),
		...(record.cwdPolicy === "session" || record.cwdPolicy === "workspace" ? { cwdPolicy: record.cwdPolicy } : {}),
		...(Object.keys(envRefs).length > 0 ? { envRefs } : {}),
	};
}

export function setExternalAgentDefaultConfig(
	settings: Settings,
	agentId: string,
	config: ExternalAgentDefaultConfig,
): void {
	const id = resolveAgentEntry(agentId)?.id ?? agentId;
	const raw = cfgExternalAgentDefaults.get(settings) as unknown;
	const map = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
	map[id] = config;
	cfgExternalAgentDefaults.set(settings, map);
}
