/**
 * Lead-only `team_config` tool (ADR-0128): project.put/list, role.put/list and
 * team.upgrade. Workers never receive this tool; catalog writes validate the
 * whole v2 marker and replace `.zeta/team.json` atomically.
 */
import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { prompt } from "@linxiraos/pi-utils";
import teamConfigDescription from "../prompts/tools/team-config.md" with { type: "text" };
import { applyTeamConfigOperation, resolveTeamRootFromCwd, type TeamConfigOp } from "../team/config-ops";
import {
	createSubroom,
	isActiveTeamScope,
	isTeamRoomEnabled,
	listSubrooms,
	setTeamRoomEnabled,
	startSubroomRound,
	stopSubroomRound,
	subroomRecommendation,
	syncMains,
} from "../vibe/team-rooms";
import { VibeSessionRegistry, type VibeOwnerScope } from "../vibe/runtime";
import type { ToolSession } from "./index";
import { ToolError } from "./tool-errors";

export type TeamConfigOperation =
	| TeamConfigOp
	| "team.room"
	| "team.peers"
	| "subroom.create"
	| "subroom.list"
	| "subroom.round.start"
	| "subroom.round.stop";

const teamConfigSchema = type({
	op: type(
		"'project.put' | 'project.list' | 'role.put' | 'role.list' | 'team.upgrade' | 'team.room' | 'team.peers' | 'subroom.create' | 'subroom.list' | 'subroom.round.start' | 'subroom.round.stop'",
	).describe(
		"catalog/team operation: project/role catalog, idempotent v1 upgrade, Team big-room toggle, explicit mains peer admission, or Team subrooms/ordered rounds",
	),
	"project?": type("object").describe(
		"project.put payload: { id, name, kind: 'git'|'dir'|'docs', root, modules: [{ id, paths: [globs] }], inPlace?, checks? }",
	),
	"role?": type("object").describe(
		"role.put payload: { id, purpose, lifecycle: 'resident'|'ephemeral', scopes: [{ projectId, modules: [ids] }], write, model?, thinking?, retired?, reason? } or { template: 'teacher', model?, thinking? } for the bundled read-only teacher role",
	),
	"enabled?": type("boolean").describe(
		"team.room payload: true enables the Team big room, false disables it (subrooms unaffected)",
	),
	"mains?": type("string[]").describe(
		"team.peers payload: explicit registered main agent ids admitted to the Team mains room (empty clears peers)",
	),
	"subroom?": type("string > 0").describe("subroom name/slug for subroom.create/list/round.start/round.stop"),
	"members?": type("string[]").describe(
		"subroom.create payload: ordered direct first-level worker ids; the Team owner is always a member",
	),
	"lead?": type("string > 0").describe(
		"subroom.create payload: optional worker id as functional circle coordinator label (no rank or extra authority)",
	),
	"order?": type("string[]").describe(
		"subroom.round.start payload: explicit ordered worker ids to speak; omit for the subroom's member order",
	),
	"prompt?": type("string > 0").describe("subroom.round.start payload: opening prompt/message for the ordered round"),
	"roundId?": type("string > 0").describe("subroom.round.stop payload: round id returned by subroom.round.start"),
});

export interface TeamConfigToolDetails {
	op: TeamConfigOperation;
	text: string;
}

function teamOwnerScope(session: ToolSession): VibeOwnerScope {
	const ownerId = session.getAgentId?.();
	const sessionId = session.getSessionId?.() ?? session.sessionManager?.getSessionId?.();
	if (!ownerId || !sessionId) throw new ToolError("Team room operations require a live Team owner session.");
	const scope = VibeSessionRegistry.global().ownerScope({
		getAgentId: () => ownerId,
		getSessionId: () => sessionId,
		getSessionFile: () => session.getSessionFile(),
	});
	if (!isActiveTeamScope(scope)) {
		throw new ToolError("Team room operations require an active Team scope. Enter Team mode first (/team on).");
	}
	return scope;
}

export class TeamConfigTool implements AgentTool<typeof teamConfigSchema, TeamConfigToolDetails> {
	readonly name = "team_config";
	readonly approval = "write" as const;
	readonly label = "Team Config";
	readonly summary = "Manage the Team project/module/role catalog (lead only)";
	readonly description: string;
	readonly parameters = teamConfigSchema;
	readonly strict = true;

	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(teamConfigDescription);
	}

	async execute(
		_toolCallId: string,
		params: typeof teamConfigSchema.infer,
	): Promise<AgentToolResult<TeamConfigToolDetails>> {
		// Lead-only: workers are subagents and never receive Team tools.
		if ((this.session.taskDepth ?? 0) > 0) {
			throw new ToolError("team_config is available only to the Team lead/owner; workers cannot edit the catalog.");
		}
		const op = params.op as TeamConfigOperation;
		try {
			if (
				op === "team.room" ||
				op === "team.peers" ||
				op === "subroom.create" ||
				op === "subroom.list" ||
				op === "subroom.round.start" ||
				op === "subroom.round.stop"
			) {
				return await this.#executeRoomOperation(op, params);
			}
			const teamRoot = await resolveTeamRootFromCwd(this.session.cwd);
			const result = await applyTeamConfigOperation(teamRoot, op as TeamConfigOp, {
				...(params.project === undefined ? {} : { project: params.project }),
				...(params.role === undefined ? {} : { role: params.role }),
				context: {
					cwd: this.session.cwd,
					...(this.session.sessionManager ? { sessionManager: this.session.sessionManager } : {}),
					upgradeWorkers: VibeSessionRegistry.global().upgradeWorkerInputs(this.session),
				},
			});
			return {
				content: [{ type: "text", text: result.text }],
				details: { op: result.op, text: result.text },
			};
		} catch (error) {
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}
	}

	async #executeRoomOperation(
		op: "team.room" | "team.peers" | "subroom.create" | "subroom.list" | "subroom.round.start" | "subroom.round.stop",
		params: typeof teamConfigSchema.infer,
	): Promise<AgentToolResult<TeamConfigToolDetails>> {
		const scope = teamOwnerScope(this.session);
		if (op === "team.room") {
			if (params.enabled === undefined) throw new ToolError("team.room requires `enabled` (true or false).");
			const enabled = setTeamRoomEnabled(scope, params.enabled);
			const text = enabled
				? "Team big room enabled; workers can read and post to the Team room again."
				: "Team big room disabled; its history is retained for audit and workers must use Team subrooms.";
			return { content: [{ type: "text", text }], details: { op, text } };
		}
		if (op === "team.peers") {
			if (!params.mains) {
				throw new ToolError(
					"team.peers requires `mains` (an array of registered main agent ids; pass an empty array to clear peers).",
				);
			}
			const snapshot = syncMains(scope, params.mains);
			const members = snapshot.mains.members.map(member => member.agentId);
			const text = `Team mains room peers: ${members.join(", ") || "(none)"}.`;
			return { content: [{ type: "text", text }], details: { op, text } };
		}
		if (op === "subroom.list") {
			const subrooms = listSubrooms(scope);
			const recommendation = subroomRecommendation(scope);
			const lines = [
				`Team room: ${isTeamRoomEnabled(scope) ? "enabled" : "disabled"}`,
				`Direct first-level workers: ${recommendation.workerCount}; subroom recommendation: ${recommendation.recommended ? "yes" : "no"} (threshold >${recommendation.threshold})`,
				recommendation.message,
				...(subrooms.length === 0
					? ["- (no Team subrooms)"]
					: subrooms.map(
							room =>
								`- ${room.slug} (${room.roomId})${room.lead ? ` lead=${room.lead}` : ""} members=[${room.members
									.filter(member => member.role === "worker")
									.map(member => member.agentId)
									.join(", ")}] lastSeq=${room.lastSeq}`,
						)),
			];
			const text = lines.join("\n");
			return { content: [{ type: "text", text }], details: { op, text } };
		}
		if (!params.subroom?.trim()) throw new ToolError(`${op} requires a subroom name.`);
		if (op === "subroom.create") {
			if (!params.members || params.members.length === 0) {
				throw new ToolError(
					"subroom.create requires a non-empty `members` array of direct first-level worker ids.",
				);
			}
			const view = createSubroom(scope, {
				name: params.subroom,
				members: params.members,
				...(params.lead === undefined ? {} : { lead: params.lead }),
			});
			const text = `Saved Team subroom "${view.slug}" (${view.roomId}) with members [${view.members
				.filter(member => member.role === "worker")
				.map(member => member.agentId)
				.join(", ")}]${view.lead ? `, lead=${view.lead}` : ""}.`;
			return { content: [{ type: "text", text }], details: { op, text } };
		}
		if (op === "subroom.round.start") {
			if (!params.prompt?.trim()) throw new ToolError("subroom.round.start requires `prompt`.");
			const result = await startSubroomRound(scope, {
				subroom: params.subroom,
				prompt: params.prompt,
				...(params.order === undefined ? {} : { order: params.order }),
			});
			const next = result.deliveries.filter(item => item.accepted).map(item => item.agentId);
			const text = `Started serial round ${result.roundId} in Team subroom "${result.subroom}" (#${result.event.seq}).${
				next.length > 0 ? ` Delivered opener to: ${next.join(", ")}.` : " No live worker accepted the opener."
			}`;
			return { content: [{ type: "text", text }], details: { op, text } };
		}
		if (!params.roundId?.trim()) throw new ToolError("subroom.round.stop requires `roundId`.");
		const result = await stopSubroomRound(scope, params.subroom, params.roundId);
		const text = `Stopped Team subroom round ${result.roundId} in "${params.subroom}" (#${result.event.seq}).`;
		return { content: [{ type: "text", text }], details: { op, text } };
	}
}
