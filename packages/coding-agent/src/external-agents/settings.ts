/**
 * External-agent settings (ADR-0214). Detection never starts an agent; the
 * owner grants "AI may start" per agent, and every decision is audited.
 */
import { register } from "../config/registry";

const EMPTY_RECORD: Record<string, unknown> = {};
const EMPTY_ARRAY: unknown[] = [];

export const cfgExternalAgentsEnabled = register({
	id: "externalAgents.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "External Agents",
		label: "External Agents",
		description: "Expose detected third-party ACP agents to task/Team dispatch (never auto-starts or auto-installs)",
	},
});

/** Map agentId → `{ decision: "always" | "deny", at, by }`; explicit user consent only. */
export const cfgExternalAgentConsent = register({
	id: "externalAgents.consent",
	type: "record",
	default: EMPTY_RECORD,
});

/** Append-only audit entries `{ agentId, decision, at, by }`. */
export const cfgExternalAgentAudit = register({
	id: "externalAgents.audit",
	type: "array",
	default: EMPTY_ARRAY,
});

/** Per-agent default configuration `{ [agentId]: { model?, authMethod?, cwdPolicy?, envRefs? } }`. */
export const cfgExternalAgentDefaults = register({
	id: "externalAgents.defaults",
	type: "record",
	default: EMPTY_RECORD,
});
