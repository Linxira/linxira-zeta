/**
 * Pages operations — the body-free personal Factory projection.
 *
 * Owned operations: `board.get` (query only).
 *
 * `board.get` is one read model composed from producers that already exist,
 * with no second store, scheduler, or agent-management hierarchy:
 * - the Team graph (`team.graph.get`) with every room event **body** removed;
 * - the user board from `GET /api/board` with every card **brief** removed;
 * - the profile identity probe (`GET /api/server/identity`), reduced to the
 *   three display fields;
 * - the real "needs you" set: answerable extension-UI dialogs that live
 *   sessions are currently waiting on (`AgentSessionWrapper.pendingUserDialogs`).
 *   A session's backpressure or queued input is not a question, so those are
 *   never counted here.
 *
 * Every part is optional in the result. A producer that fails contributes a
 * `gaps[]` entry instead of an empty array, because "no cards" and "the board
 * could not be read" are different facts. The work items are the gateway's own
 * active board root for this profile (the same root the pre-read-model page
 * read); the optional `workspaceId` scopes the graph exactly like
 * `team.graph.get`. Transcripts, room bodies, card briefs, dialog titles, and
 * answer payloads never cross this boundary.
 */
import { isRecord } from "@linxiraos/pi-utils";
import type {
	OpsAttentionItem,
	OpsAttentionMethod,
	OpsBoardCard,
	OpsBoardGap,
	OpsBoardIdentity,
	OpsBoardReadModel,
	OpsBoardWork,
	SessionId,
	TeamGraphReadModel,
	WorkspaceId,
} from "../contract/index.js";
import { getRpcSession, listLiveRpcSessions } from "../../web-gateway/agents.js";
import type { PagesFamily, PagesHostContext } from "../registry.js";
import { gatewayJson, invalid, unavailable } from "../gateway.js";
import { currentPagesSelection } from "../selection.js";
import { readTeamGraph } from "./team.js";

const BOARD_ROUTE = "/api/board";
const IDENTITY_ROUTE = "/api/server/identity";

/** A graph older than this is displayed as stale, never as live. */
export const OPS_BOARD_STALE_AFTER_MS = 30_000;

function nonEmpty(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

/** One room event without its body; only fields the graph renderer reads. */
function bodyFreeEvent(value: unknown): unknown {
	if (!isRecord(value)) return value;
	const targets = Array.isArray(value.targets)
		? value.targets.filter((target): target is string => typeof target === "string")
		: undefined;
	return {
		...(typeof value.seq === "number" ? { seq: value.seq } : {}),
		...(typeof value.sentAt === "string" ? { sentAt: value.sentAt } : {}),
		...(typeof value.senderId === "string" ? { senderId: value.senderId } : {}),
		...(typeof value.senderName === "string" ? { senderName: value.senderName } : {}),
		...(targets === undefined ? {} : { targets }),
	};
}

/**
 * The existing Team graph with room event bodies removed. The cache object is
 * never mutated: only rooms that carry events get a new node array.
 */
export function stripRoomBodies(graph: TeamGraphReadModel): TeamGraphReadModel {
	let changed = false;
	const nodes = graph.nodes.map(node => {
		if (node.kind !== "db-room" || node.events === undefined) return node;
		changed = true;
		return { ...node, events: node.events.map(bodyFreeEvent) } as (typeof graph.nodes)[number];
	});
	return changed ? { ...graph, nodes } : graph;
}

/** Narrow `GET /api/board`; `undefined` means the payload is unusable. */
export function projectWork(payload: unknown): OpsBoardWork | undefined {
	if (!isRecord(payload) || !Array.isArray(payload.cards) || !Array.isArray(payload.warnings)) return undefined;
	const cards: OpsBoardCard[] = [];
	for (const value of payload.cards) {
		if (!isRecord(value)) return undefined;
		const id = nonEmpty(value.id);
		const title = nonEmpty(value.title);
		const column = nonEmpty(value.column);
		const file = nonEmpty(value.file);
		const tags = Array.isArray(value.tags) ? value.tags : undefined;
		const assignee = value.assignee === "user" || value.assignee === "agent" ? value.assignee : undefined;
		const due = value.due === null ? null : nonEmpty(value.due);
		const completedAt =
			value.completedAt === undefined || value.completedAt === null ? null : nonEmpty(value.completedAt);
		const completedBy =
			value.completedBy === undefined || value.completedBy === null ? null : nonEmpty(value.completedBy);
		if (
			id === undefined ||
			title === undefined ||
			column === undefined ||
			file === undefined ||
			tags === undefined ||
			assignee === undefined ||
			(value.due !== null && due === undefined) ||
			completedAt === undefined ||
			completedBy === undefined
		) {
			return undefined;
		}
		if (!tags.every((tag): tag is string => typeof tag === "string")) return undefined;
		cards.push({ id, title, column, tags, assignee, due: due ?? null, completedAt, completedBy, file });
	}
	const warnings: Array<{ file: string; reason: string }> = [];
	for (const value of payload.warnings) {
		if (!isRecord(value)) return undefined;
		const file = nonEmpty(value.file);
		if (file === undefined || typeof value.reason !== "string") return undefined;
		warnings.push({ file, reason: value.reason });
	}
	return { cards, warnings };
}

/** Only the profile facts the Factory header displays; never pid, root, or paths. */
export function projectIdentity(payload: unknown): OpsBoardIdentity | undefined {
	if (!isRecord(payload)) return undefined;
	const profile = nonEmpty(payload.profile);
	const hostname = nonEmpty(payload.hostname);
	const version = nonEmpty(payload.version);
	if (profile === undefined && hostname === undefined && version === undefined) return undefined;
	return {
		...(profile === undefined ? {} : { profile }),
		...(hostname === undefined ? {} : { hostname }),
		...(version === undefined ? {} : { version }),
	};
}

/** One live session's answerable dialogs, as the attention producer reports them. */
export interface LiveDialogs {
	readonly sessionId: string;
	readonly dialogs: ReadonlyArray<{
		readonly id: string;
		readonly method: OpsAttentionMethod;
		readonly since: number;
	}>;
}

/**
 * Project real "needs you" rows from open session dialogs. Nothing else is
 * admitted: an empty array means no producer currently reports a question.
 */
export function projectAttention(sessions: readonly LiveDialogs[]): OpsAttentionItem[] {
	const items: OpsAttentionItem[] = [];
	for (const session of sessions) {
		for (const dialog of session.dialogs) {
			if (!Number.isFinite(dialog.since)) continue;
			items.push({
				id: `dialog:${session.sessionId}:${dialog.id}`,
				source: "session-dialog",
				method: dialog.method,
				sessionId: session.sessionId as SessionId,
				since: new Date(dialog.since).toISOString(),
			});
		}
	}
	items.sort((left, right) => left.since.localeCompare(right.since) || left.id.localeCompare(right.id));
	return items;
}

/** Every answerable dialog a live session is currently waiting on. */
function collectAttention(): { readonly items: OpsAttentionItem[]; readonly failed: boolean } {
	try {
		const sessions: LiveDialogs[] = [];
		for (const live of listLiveRpcSessions()) {
			const dialogs = getRpcSession(live.id)?.pendingUserDialogs();
			if (dialogs === undefined) continue;
			sessions.push({ sessionId: live.id, dialogs });
		}
		return { items: projectAttention(sessions), failed: false };
	} catch {
		return { items: [], failed: true };
	}
}

/** Fields one `board.get` call may compose. */
export interface OpsBoardComposition {
	readonly generatedAt?: Date;
	readonly version?: string;
	readonly graphUnchanged?: boolean;
	readonly graph?: TeamGraphReadModel;
	readonly work?: OpsBoardWork;
	readonly identity?: OpsBoardIdentity;
	readonly needsYou?: ReadonlyArray<OpsAttentionItem>;
	readonly gaps?: ReadonlyArray<OpsBoardGap>;
}

/** Assemble the public read model; `gaps` is always present, in producer order. */
export function composeOpsBoard(input: OpsBoardComposition): OpsBoardReadModel {
	const graph = input.graph === undefined ? undefined : stripRoomBodies(input.graph);
	return {
		generatedAt: (input.generatedAt ?? new Date()).toISOString(),
		...(input.version === undefined ? {} : { version: input.version }),
		...(input.graphUnchanged === true ? { graphUnchanged: true as const } : {}),
		staleAfterMs: OPS_BOARD_STALE_AFTER_MS,
		identity: input.identity ?? {},
		...(graph === undefined ? {} : { graph }),
		...(input.work === undefined ? {} : { work: input.work }),
		needsYou: input.needsYou ?? [],
		gaps: input.gaps ?? [],
	};
}

const GRAPH_GAP: OpsBoardGap = {
	id: "graph",
	detail: "The Team graph producer did not answer; agent topology is missing.",
};
const BOARD_GAP: OpsBoardGap = {
	id: "board",
	detail: "The board producer did not answer; work items are missing.",
};
const IDENTITY_GAP: OpsBoardGap = {
	id: "identity",
	detail: "The identity probe did not answer; profile facts are unknown.",
};
const ATTENTION_GAP: OpsBoardGap = {
	id: "attention",
	detail: "The live-session dialog producer did not answer; needs-you is unknown.",
};

function parseInput(input: unknown): { readonly workspaceId?: WorkspaceId; readonly sinceVersion?: string } {
	if (!isRecord(input)) throw invalid("input must be an object");
	const workspaceId = input.workspaceId;
	const sinceVersion = input.sinceVersion;
	if (workspaceId !== undefined && (typeof workspaceId !== "string" || workspaceId === "")) {
		throw invalid("workspaceId must be a non-empty string");
	}
	if (sinceVersion !== undefined && typeof sinceVersion !== "string") {
		throw invalid("sinceVersion must be a string");
	}
	return {
		...(workspaceId === undefined ? {} : { workspaceId: workspaceId as WorkspaceId }),
		...(sinceVersion === undefined ? {} : { sinceVersion }),
	};
}

/** `board.get` — one body-free projection over the active Host profile. */
export async function readBoard(input: unknown, context?: PagesHostContext): Promise<OpsBoardReadModel> {
	const { workspaceId, sinceVersion } = parseInput(input);
	const selection = context?.selection ?? currentPagesSelection();
	if (selection?.closed === true) throw unavailable("conversation context is closed");
	if (selection !== undefined && workspaceId !== undefined && workspaceId !== selection.workspaceId) {
		throw invalid("workspaceId does not belong to this conversation context");
	}

	const gaps: OpsBoardGap[] = [];

	const boardPromise = gatewayJson<unknown>(BOARD_ROUTE).catch(() => undefined);
	const identityPromise = gatewayJson<unknown>(IDENTITY_ROUTE).catch(() => undefined);
	let graph: TeamGraphReadModel | undefined;
	try {
		graph = await readTeamGraph(
			{
				...(workspaceId === undefined ? {} : { workspaceId }),
				...(sinceVersion === undefined ? {} : { sinceVersion }),
			},
			context,
		);
	} catch {
		gaps.push(GRAPH_GAP);
	}

	const [boardPayload, identityPayload] = await Promise.all([boardPromise, identityPromise]);
	const work = boardPayload === undefined ? undefined : projectWork(boardPayload);
	if (work === undefined) gaps.push(BOARD_GAP);
	const identity = identityPayload === undefined ? undefined : projectIdentity(identityPayload);
	if (identity === undefined) gaps.push(IDENTITY_GAP);
	const attention = collectAttention();
	if (attention.failed) gaps.push(ATTENTION_GAP);

	const graphUnchanged = graph?.unchanged === true;
	return composeOpsBoard({
		version: graph?.version,
		...(graphUnchanged ? { graphUnchanged: true } : {}),
		...(graph === undefined || graphUnchanged ? {} : { graph }),
		...(work === undefined ? {} : { work }),
		...(identity === undefined ? {} : { identity }),
		needsYou: attention.items,
		gaps,
	});
}

/** Body-free personal Factory projection; read-only. */
export const boardOps: PagesFamily = {
	id: "board",
	queries: {
		"board.get": readBoard,
	},
};
