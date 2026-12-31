/**
 * First-level worker addressability.
 *
 * A top-level main is the user's single Team coordinator: it may address peer
 * mains and its own direct first-level workers. Nested task descendants stay
 * observable through Team aggregate/structure (Team Hub / Factories), but they
 * are never direct message, history, or `agent://` endpoints for that main.
 * Subagents keep the flat peer namespace they already use for parent/sibling
 * coordination; only the coordinator is bounded.
 *
 * This module is the one policy every addressing surface calls, so IRC,
 * `history://`, and `agent://` cannot drift apart. It adds no store, scheduler,
 * or transport: it only classifies refs the existing registry already holds.
 */
import type { AgentRef } from "./agent-registry";

/** The minimum ref shape a coordinator decision needs; projections may pass narrower rows. */
export type AddressableRef = Pick<AgentRef, "kind" | "parentId">;

/** An addressable ref also needs the id used by self and denial checks. */
export type AddressableAgent = AddressableRef & Pick<AgentRef, "id">;

/** Whether `ref` is a top-level main (the Team lead/owner). */
export function isFirstLevelCoordinator(ref: AddressableRef | undefined): boolean {
	return ref !== undefined && ref.kind === "main" && ref.parentId === undefined;
}

/**
 * Whether `sender` may address `target` directly.
 *
 * Self is always addressable. A first-level coordinator additionally addresses
 * peer mains and its own direct children; everything else under it (a
 * grandchild, a deeper descendant, or another main's worker) is aggregate-only.
 * A ref with no parent is a top-level session/peer, not a descendant, so it
 * keeps its existing direct line (legacy and singleton agents register this
 * way). Non-coordinators keep the existing flat namespace.
 */
export function isDirectlyAddressable(
	sender: AddressableAgent | undefined,
	target: AddressableAgent | undefined,
): boolean {
	if (!sender || !target) return false;
	if (target.kind === "advisor") return false;
	if (target.id === sender.id) return true;
	if (!isFirstLevelCoordinator(sender)) return true;
	if (isFirstLevelCoordinator(target)) return true;
	return target.parentId === sender.id || target.parentId === undefined;
}

/**
 * Why `target` is not directly addressable, or `undefined` when it is.
 * Only used for a proven coordinator sender; a missing ref stays silent so the
 * caller's ordinary unknown-recipient error still wins.
 */
export function addressabilityDenial(
	sender: AddressableAgent | undefined,
	target: AddressableAgent | undefined,
): string | undefined {
	if (!sender || !target || isDirectlyAddressable(sender, target)) return undefined;
	if (target.kind === "advisor") {
		return `Agent "${target.id}" is a read-only advisor transcript and cannot be addressed.`;
	}
	return (
		`Agent "${target.id}" is outside the first-level boundary of "${sender.id}": ` +
		`a top-level main may address peer mains and its own direct first-level workers, never nested descendants. ` +
		`Nested agents remain observable through Team aggregate/structure but are not message, history, or agent:// endpoints.`
	);
}
