import { AgentRegistry, isRootAgentRef, type AgentRef, type AgentRegistryApi } from "../registry/agent-registry";

/** Direct child of a main agent carrying the explicit longTerm marker (ADR-0233). */
export function isDirectLongTermChild(
	ref: Pick<AgentRef, "kind" | "parentId" | "longTerm">,
	registry: Pick<AgentRegistryApi, "get"> = AgentRegistry.global(),
): boolean {
	if (ref.kind !== "sub" || ref.longTerm !== true || !ref.parentId) return false;
	const parent = registry.get(ref.parentId);
	return parent !== undefined && isRootAgentRef(parent);
}

/** Main agents and direct long-term child subagents are valid IM binding targets. */
export function isEligibleImBindingTarget(
	ref: Pick<AgentRef, "kind" | "parentId" | "longTerm"> | undefined,
	registry: Pick<AgentRegistryApi, "get"> = AgentRegistry.global(),
): boolean {
	if (!ref) return true;
	return isRootAgentRef(ref) || isDirectLongTermChild(ref, registry);
}

/** Server-side rejection for a stale/forged ordinary-subagent binding target. */
export function imBindingTargetError(
	id: string,
	ref: Pick<AgentRef, "kind" | "parentId" | "longTerm"> | undefined,
	registry: Pick<AgentRegistryApi, "get"> = AgentRegistry.global(),
): string | undefined {
	if (!ref || isEligibleImBindingTarget(ref, registry)) return undefined;
	if (ref.kind === "sub" && ref.longTerm === true) {
		return `IM binds a main conversation or a direct long-term child subagent; "${id}" is a long-term child but not a direct child of a main agent.`;
	}
	return `IM binds a main conversation or a direct long-term child subagent; "${id}" is an ordinary ${ref.kind} agent.`;
}
