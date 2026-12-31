import * as path from "node:path";
import type {
	ActiveTeamAgentRow,
	ActiveTeamEventRow,
	ActiveTeamHubSnapshot,
	ActiveTeamHubSource,
	ActiveTeamRepoRow,
	ActiveTeamRepoSnapshot,
	ActiveTeamRoomRow,
	ActiveTeamSubroomRow,
} from "../modes/view-model/overlays/active-team-hub";
import { AgentRegistry, type AgentRef, type AgentRegistryApi } from "../registry/agent-registry";
import { type GitCatalogCache, type GitTarget, type GitTargetRow, loadTeamGitCatalog } from "../team/git-catalog";
import { collectTeamDescendants } from "../team/scope";
import { VibeSessionRegistry, type VibeOwnerScope, type VibeWorkerView } from "./runtime";
import { ensureLeader, postTeamRoomTarget, snapshot, type TeamRoomSnapshot } from "./team-rooms";

/** Cap on nested task descendants projected into one Team Hub/graph snapshot. */
export const TEAM_HUB_DESCENDANT_CAP = 100;

/**
 * Nested task descendants of the given direct Team worker ids, bounded to
 * `cap` rows (parents before children). The Team persona/room membership stays
 * first-level; this is an observability projection only.
 */
export function collectTeamDescendantRefs(
	registry: Pick<AgentRegistryApi, "list" | "get">,
	workerIds: ReadonlySet<string>,
	cap = TEAM_HUB_DESCENDANT_CAP,
): { readonly refs: AgentRef[]; readonly truncated: number } {
	if (workerIds.size === 0) return { refs: [], truncated: 0 };
	const candidates = registry.list().filter(ref => ref.kind === "sub" && ref.parentId !== undefined);
	const all = collectTeamDescendants(candidates, workerIds);
	if (all.length <= cap) return { refs: all, truncated: 0 };
	return { refs: all.slice(0, cap), truncated: all.length - cap };
}

export interface ProjectActiveTeamHubOptions {
	/**
	 * Live session id currently holding the Team scope. An attached session
	 * observes the stored source transcript from a different session id/file;
	 * its live main row must still resolve instead of appearing offline.
	 */
	readonly activeOwnerSessionId?: string;
}

/** Join durable room membership with actual runtime/registry observations. */
export function projectActiveTeamHub(
	rooms: TeamRoomSnapshot,
	workers: readonly VibeWorkerView[],
	registry: AgentRegistryApi,
	options: ProjectActiveTeamHubOptions = {},
): ActiveTeamHubSnapshot {
	const candidate = registry.get(rooms.owner.agentId);
	const currentFile = candidate?.session?.sessionManager.getSessionFile();
	const sourceFile = rooms.ownerScope.parentSessionFile;
	const sameFile = currentFile
		? sourceFile !== null && path.resolve(currentFile) === path.resolve(sourceFile)
		: sourceFile === null;
	const candidateSessionId = candidate?.session?.sessionManager.getSessionId();
	const attachedOwner =
		options.activeOwnerSessionId !== undefined &&
		options.activeOwnerSessionId !== rooms.ownerScope.parentSessionId &&
		candidateSessionId === options.activeOwnerSessionId;
	const ownerRef =
		attachedOwner || (sameFile && candidateSessionId === rooms.ownerScope.parentSessionId) ? candidate : undefined;
	const agents: ActiveTeamAgentRow[] = [
		{
			id: rooms.owner.agentId,
			label: ownerRef?.displayName ?? rooms.owner.label,
			kind: "main",
			status: ownerRef?.session
				? ownerRef.status
				: ownerRef?.status === "parked" || ownerRef?.status === "aborted"
					? ownerRef.status
					: "offline",
			...(ownerRef ? { createdAt: ownerRef.createdAt, lastActivityAt: ownerRef.lastActivity } : {}),
			...(ownerRef?.activity ? { activity: ownerRef.activity } : {}),
			...(ownerRef ? { registryGeneration: ownerRef.generation } : {}),
			canObserve: Boolean(ownerRef?.session || ownerRef?.sessionFile),
		},
	];
	const members = new Map(rooms.team.members.map(member => [member.agentId, member]));
	const byId = new Map(workers.map(worker => [worker.id, worker]));
	// Include a live direct worker even if the room membership sync has not
	// caught up yet; durable members still project their aborted tombstones.
	const workerIds = new Set<string>([
		...rooms.team.members.filter(member => member.role === "worker").map(member => member.agentId),
		...workers.filter(worker => worker.state !== "dead").map(worker => worker.id),
	]);
	for (const memberId of workerIds) {
		const member = members.get(memberId);
		const worker = byId.get(memberId);
		const candidate = registry.get(memberId);
		const sameFile = worker?.sessionFile === undefined || candidate?.sessionFile === worker.sessionFile;
		const ref =
			candidate?.kind === "sub" && candidate.parentId === rooms.ownerScope.ownerId && sameFile
				? candidate
				: undefined;
		const status: ActiveTeamAgentRow["status"] =
			worker?.state === "dead"
				? "aborted"
				: worker?.state === "running" || worker?.state === "starting"
					? "running"
					: ref?.session
						? ref.status
						: ref?.status === "parked" || ref?.status === "aborted"
							? ref.status
							: worker?.state === "idle"
								? "idle"
								: "offline";
		agents.push({
			id: memberId,
			label: ref?.displayName ?? member?.label ?? worker?.id ?? memberId,
			kind: "worker",
			parentId: rooms.ownerScope.ownerId,
			status,
			...(worker
				? { createdAt: worker.createdAt, lastActivityAt: worker.lastActivityAt }
				: ref
					? { createdAt: ref.createdAt, lastActivityAt: ref.lastActivity }
					: {}),
			role: worker?.identity.role ?? member?.moduleRole,
			generation: worker?.identity.generation ?? member?.generation,
			lifecycle: worker?.identity.lifecycle ?? member?.lifecycle,
			...(worker?.projectId ? { projectId: worker.projectId } : {}),
			...(worker?.modules?.length ? { modules: worker.modules } : {}),
			...(worker?.lease ? { lease: worker.lease } : {}),
			...(worker?.lastSummary ? { lastSummary: worker.lastSummary } : {}),
			...(worker?.violations?.length ? { violations: worker.violations } : {}),
			...(worker?.cli ? { cli: worker.cli } : {}),
			...(worker?.model ? { model: worker.model } : {}),
			...(worker?.thinking ? { thinking: worker.thinking } : {}),
			...(worker?.personaId ? { personaId: worker.personaId } : {}),
			...(worker?.externalAgent ? { externalAgent: worker.externalAgent } : {}),
			...(worker?.externalSessionId ? { externalSessionId: worker.externalSessionId } : {}),
			...(worker?.turnMessage ? { assignment: worker.turnMessage } : {}),
			...(worker?.queued ? { queued: worker.queued } : {}),
			...(ref?.activity || worker?.currentTool || worker?.lastActivity
				? { activity: ref?.activity ?? worker?.currentTool ?? worker?.lastActivity }
				: {}),
			...(ref ? { registryGeneration: ref.generation } : {}),
			canObserve: Boolean(ref?.session || ref?.sessionFile),
		});
	}
	const projectEvents = (events: TeamRoomSnapshot["team"]["events"]): readonly ActiveTeamEventRow[] =>
		events.map(event => {
			const targets = Array.isArray(event.metadata?.targets)
				? event.metadata.targets.filter((id): id is string => typeof id === "string" && id !== "")
				: undefined;
			return {
				seq: event.seq,
				sentAt: event.sentAt,
				senderId: event.senderId,
				senderName: event.senderName,
				body: event.body,
				...(targets && targets.length > 0 ? { targets } : {}),
			};
		});
	// Nested task descendants under direct Team workers are projected with
	// parent links for observability only; they never join rooms/mentions.
	const directWorkerIds = new Set<string>([
		...rooms.team.members.filter(member => member.role === "worker").map(member => member.agentId),
		...workers.filter(worker => worker.state !== "dead").map(worker => worker.id),
	]);
	const workerLifecycle = new Map<string, "resident" | "ephemeral">();
	for (const memberId of directWorkerIds) {
		const worker = byId.get(memberId);
		const lifecycle = worker?.identity.lifecycle ?? members.get(memberId)?.lifecycle;
		if (lifecycle === "resident" || lifecycle === "ephemeral") workerLifecycle.set(memberId, lifecycle);
	}
	const descendants = collectTeamDescendantRefs(registry, directWorkerIds);
	const projectedDescendantIds = new Set<string>();
	const ancestorWorkerId = (ref: AgentRef): string | undefined => {
		let parentId = ref.parentId;
		const visited = new Set<string>();
		while (parentId && !visited.has(parentId)) {
			visited.add(parentId);
			if (directWorkerIds.has(parentId)) return parentId;
			parentId = registry.get(parentId)?.parentId;
		}
		return undefined;
	};
	for (const ref of descendants.refs) {
		if (projectedDescendantIds.has(ref.id)) continue;
		const parentId =
			ref.parentId && (directWorkerIds.has(ref.parentId) || projectedDescendantIds.has(ref.parentId))
				? ref.parentId
				: (ancestorWorkerId(ref) ?? rooms.ownerScope.ownerId);
		const rootWorkerId = ancestorWorkerId(ref);
		const lifecycle = rootWorkerId ? workerLifecycle.get(rootWorkerId) : undefined;
		const status: ActiveTeamAgentRow["status"] = ref.session
			? ref.status
			: ref.status === "parked" || ref.status === "aborted"
				? ref.status
				: "offline";
		agents.push({
			id: ref.id,
			label: ref.displayName || ref.id,
			kind: "worker",
			parentId,
			status,
			createdAt: ref.createdAt,
			lastActivityAt: ref.lastActivity,
			...(ref.history?.agent ? { role: ref.history.agent } : {}),
			...(lifecycle ? { lifecycle } : {}),
			...(ref.activity ? { activity: ref.activity } : {}),
			registryGeneration: ref.generation,
			canObserve: Boolean(ref.session || ref.sessionFile),
		});
		projectedDescendantIds.add(ref.id);
	}
	const roomRows: ActiveTeamRoomRow[] = [rooms.team, rooms.mains, ...(rooms.leader ? [rooms.leader] : [])].map(
		room => ({
			id: room.roomId,
			room: room.room,
			name: room.name,
			members: room.members,
			createdAt: room.createdAt,
			updatedAt: room.updatedAt,
			events: projectEvents(room.events),
			lastSeq: room.lastSeq,
		}),
	);
	const subroomRows: ActiveTeamSubroomRow[] = (rooms.subrooms ?? []).map(subroom => ({
		id: subroom.roomId,
		slug: subroom.slug,
		name: subroom.name || subroom.slug,
		...(subroom.lead === undefined ? {} : { lead: subroom.lead }),
		members: subroom.members,
		createdAt: subroom.createdAt,
		updatedAt: subroom.updatedAt,
		events: projectEvents(subroom.events),
		lastSeq: subroom.lastSeq,
	}));
	return {
		teamKey: rooms.teamKey,
		label: rooms.owner.label,
		ownerId: rooms.owner.agentId,
		...(rooms.subroomRecommendation?.recommended ? { warning: rooms.subroomRecommendation.message } : {}),
		agents,
		...(descendants.truncated > 0 ? { descendantsTruncated: descendants.truncated } : {}),
		rooms: roomRows,
		subrooms: subroomRows,
	};
}

/** Host facts the bounded Team repository pane needs; omitted cwd means no Team layout. */
export interface ActiveTeamHubSourceOptions {
	/** Resolves `.zeta/team.json` upward from here without any recursive scan. */
	readonly cwd?: string;
	/** Row cap; the catalog clamps it to its own maximum. */
	readonly repoLimit?: number;
	readonly repoCache?: GitCatalogCache;
	/** Local owner worker controls; attached mirrors omit them. */
	readonly spawnWorker?: ActiveTeamHubSource["spawnWorker"];
	readonly configureWorker?: ActiveTeamHubSource["configureWorker"];
}

function repoSnapshot(rows: readonly (GitTarget | GitTargetRow)[], truncated: boolean): ActiveTeamRepoSnapshot {
	const repos: ActiveTeamRepoRow[] = [];
	for (const row of rows) {
		if (row.kind === "checkout") continue;
		repos.push({
			path: row.path,
			name: row.name,
			kind: row.kind,
			readOnly: row.readOnly,
			summary: "staged" in row ? row : null,
			...(row.detail ? { detail: row.detail } : {}),
		});
	}
	return { repos, truncated };
}

/** Captures the source scope once: /resume never retargets this open Hub to another Team. */
export function createActiveTeamHubSource(
	owner: VibeOwnerScope,
	options: ActiveTeamHubSourceOptions = {},
): ActiveTeamHubSource {
	const source = { ...owner };
	const cwd = options.cwd;
	return {
		load: async () => {
			try {
				ensureLeader(source);
			} catch {
				// A transient registry change (a main leaving while the Hub opens)
				// must not take down the whole Team view; the next refresh retries.
			}
			const activeOwnerSessionId = VibeSessionRegistry.global().activeTeamHolder(source);
			return projectActiveTeamHub(
				snapshot(source, { limit: 100 }),
				VibeSessionRegistry.global().view(source),
				AgentRegistry.global(),
				activeOwnerSessionId === undefined ? {} : { activeOwnerSessionId },
			);
		},
		...(cwd
			? {
					loadRepos: async (publishTargets): Promise<ActiveTeamRepoSnapshot> => {
						const catalog = await loadTeamGitCatalog({
							cwd,
							maxTargets: options.repoLimit,
							cache: options.repoCache,
							onTargets: ({ targets, truncated }) => publishTargets(repoSnapshot(targets, truncated)),
						});
						return repoSnapshot(catalog.rows, catalog.truncated);
					},
				}
			: {}),
		post: (body, room, targets) => postTeamRoomTarget(source, source.ownerId, body, room, targets),
		...(options.spawnWorker ? { spawnWorker: options.spawnWorker } : {}),
		...(options.configureWorker ? { configureWorker: options.configureWorker } : {}),
		subscribe: listener => {
			const offRegistry = AgentRegistry.global().onChange(listener);
			const offVibe = VibeSessionRegistry.global().onChange(listener);
			return () => {
				offRegistry();
				offVibe();
			};
		},
	};
}
