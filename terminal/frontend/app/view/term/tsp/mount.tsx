// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useMemo, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../../../i18n";
import { fireAndForget } from "@/util/util";
import { createBlockSplitHorizontally } from "@/store/global";
import type { TermWrap } from "../termwrap";
import { AmbientTank } from "./ambient";
import { activeAmbientSurface, AMBIENT_SESSION_ROLE, evaluateAmbientEligibility } from "./ambient-eligibility";
import { WelcomeArt } from "./welcome";
import {
	hasReadableTspSurface,
	tspSurfaceCoversPane,
	type TspHost,
	type TspHostNode,
	type TspHostSnapshot,
	type TspSurfaceSnapshot,
} from "./host";
import type { TspDocument, TspNode, TspSurfaceEvent } from "./render-types";
import { TspSurface } from "./renderer";
import "./renderer.css";

const TERMINAL_THEME_VARS: Readonly<Record<string, string>> = {
	black: "--term-black",
	red: "--term-red",
	green: "--term-green",
	yellow: "--term-yellow",
	blue: "--term-blue",
	magenta: "--term-magenta",
	cyan: "--term-cyan",
	white: "--term-white",
	brightBlack: "--term-bright-black",
	brightRed: "--term-bright-red",
	brightGreen: "--term-bright-green",
	brightYellow: "--term-bright-yellow",
	brightBlue: "--term-bright-blue",
	brightMagenta: "--term-bright-magenta",
	brightCyan: "--term-bright-cyan",
	brightWhite: "--term-bright-white",
	gray: "--term-gray",
	foreground: "--term-foreground",
	background: "--term-background",
	selectionBackground: "--term-selection-background",
	cursor: "--term-cursor-accent",
};

/** Publish the active xterm theme to the TSP surface as the terminal `--term-*` tokens. */
function terminalThemeVars(termWrap: TermWrap | null | undefined): CSSProperties {
	const theme = termWrap?.terminal?.options?.theme as unknown as
		| Readonly<Record<string, unknown>>
		| undefined;
	const vars: Record<string, string> = {};
	if (theme) {
		for (const [key, property] of Object.entries(TERMINAL_THEME_VARS)) {
			const value = theme[key];
			if (typeof value === "string" && value.length > 0 && value !== "#00000000" && !/^transparent$/i.test(value)) {
				vars[property] = value;
			}
		}
	}
	return vars as CSSProperties;
}

/** Adapt the host's compact node map to the renderer's view contract. */
export function toTspDocument(surface: TspSurfaceSnapshot): TspDocument {
	const nodes = new Map<string, TspNode>();
	const build = (node: TspHostNode): TspNode => {
		const existing = nodes.get(node.id);
		if (existing) return existing;
		const view: TspNode = { id: node.id, kind: node.k, props: node.p, children: [] };
		// Reveal/scroll are node directives, not wire props: carry them so the
		// surface can act on the host's last op for this node.
		if (node.reveal !== undefined) view.reveal = node.reveal;
		if (node.scroll !== undefined) view.scroll = node.scroll;
		nodes.set(node.id, view);
		for (const id of node.children) {
			const child = surface.nodes.get(id);
			if (child) (view.children as TspNode[]).push(build(child));
		}
		return view;
	};
	const root = surface.nodes.get(surface.rootId);
	if (root) build(root);
	return { rootIds: root ? [root.id] : [], nodes };
}

export function useTspHostSnapshot(host: TspHost | null | undefined): TspHostSnapshot | null {
	return useSyncExternalStore(
		useCallback((listener: () => void) => host?.subscribe(listener) ?? (() => {}), [host]),
		useCallback(() => host?.getSnapshot() ?? null, [host]),
	);
}

/** Hidden easter egg: `?welcome=aquarium` swaps the glyph backdrop for the tank. */
function welcomeIsAquarium(): boolean {
	if (typeof window === "undefined") return false;
	return new URLSearchParams(window.location.search).get("welcome") === "aquarium";
}

/** Layout for a flow or kept surface anchored at an xterm row. */
function anchoredPaneStyle(anchorTop: number | undefined): CSSProperties {
	const top = anchorTop !== undefined ? `${Math.round(anchorTop)}px` : undefined;
	return {
		position: "absolute",
		left: 0,
		right: 0,
		...(top !== undefined
			? { top: "var(--tsp-anchor-top, 0px)", maxHeight: "calc(100% - var(--tsp-anchor-top, 0px))" }
			: { bottom: 0, maxHeight: "100%" }),
		height: "auto",
		minHeight: 0,
		maxWidth: "100%",
		overflow: "auto",
		pointerEvents: "auto",
		...(top !== undefined ? { "--tsp-anchor-top": top } : {}),
	} as CSSProperties;
}

/** Mount the pages owned by the terminal block. Keep the conversation mounted during navigation. */
export function TspSurfaceMount({
	termWrap,
	focused,
	transparency,
}: {
	termWrap: TermWrap | null;
	focused: boolean;
	transparency?: number;
}) {
	const host = termWrap?.tspHost ?? null;
	const snapshot = useTspHostSnapshot(host);
	const container = termWrap?.getTspSurfaceContainer() ?? null;
	if (!termWrap || !host || !snapshot || !container || !hasReadableTspSurface(snapshot)) return null;
	return createPortal(
		<TspSurfaceMountView
			termWrap={termWrap}
			host={host}
			snapshot={snapshot}
			focused={focused}
			transparency={transparency}
		/>,
		container,
	);
}

export interface TspSurfaceMountViewProps {
	readonly termWrap: TermWrap;
	readonly host: TspHost;
	readonly snapshot: TspHostSnapshot;
	readonly focused: boolean;
	readonly transparency?: number;
}

/**
 * The portal's contents, split out so tests can render the shell without a
 * live xterm instance or portal host.
 */
export function TspSurfaceMountView({ termWrap, host, snapshot, focused, transparency }: TspSurfaceMountViewProps) {
	const { t } = useI18n();
	const opening = useRef(false);

	const readOnly = !snapshot.active;
	if (!hasReadableTspSurface(snapshot)) return null;
	const surfaces = snapshot.active
		? snapshot.surfaces.filter(surface => !surface.kept && !snapshot.detached?.has(surface.id))
		: snapshot.surfaces.filter(surface => surface.kept && !snapshot.detached?.has(surface.id));
	if (surfaces.length === 0) return null;
	const covered = tspSurfaceCoversPane(snapshot);
	const active = snapshot.active ? activeAmbientSurface(snapshot) : undefined;
	// A live screen or inline surface owns the pane. Flow widgets never do:
	// they sit at their anchor row while the terminal stays visible.
	const covering = covered
		? surfaces.filter(surface => !surface.suspended && (surface.mode === "screen" || surface.mode === "inline"))
		: [];
	const visible = covered
		? (covering.find(surface => surface.id === active?.id) ??
			covering[0] ??
			surfaces.find(surface => surface.id === active?.id) ??
			surfaces[0])
		: (surfaces.find(surface => surface.id === active?.id) ?? surfaces[0]);
	// A live screen covers the conversation; an inline tab would only offer a
	// field the guest suppresses while the page exists. Flow output is not a page.
	const tabs = readOnly
		? []
		: surfaces.filter(
				surface =>
					surface.mode !== "flow" &&
					(surface.mode !== "inline" || !surfaces.some(other => other.mode === "screen")),
			);
	const showWelcome =
		!readOnly && visible?.id === active?.id && evaluateAmbientEligibility(snapshot).eligible;
	const showAquarium = showWelcome && welcomeIsAquarium();
	const title = (surface: TspSurfaceSnapshot): string => {
		if (surface.role === "zeta.git") return t("tsp.gitPage");
		if (surface.role === "zeta.resume") return t("tsp.resumePage");
		if (surface.role === "zeta.team.workspace") return t("tsp.teamWorkspace");
		if (surface.role === "zeta.inspect") return t("tsp.inspectPage");
		return surface.title || t("tsp.page");
	};
	const shellClasses = [
		"tsp-surface-shell",
		readOnly ? "tsp-surface-shell-readonly" : "",
		covered ? "tsp-surface-shell-covered" : "tsp-surface-shell-anchored",
		visible?.mode ? `tsp-surface-shell-${visible.mode}` : "",
	]
		.filter(Boolean)
		.join(" ");

	return (
		<div
			className={shellClasses}
			data-tsp-readonly={readOnly ? "true" : undefined}
			data-tsp-surface-mode={visible?.mode}
			data-tsp-kept={readOnly ? "true" : "false"}
			data-surface={visible?.role || undefined}
			data-app={snapshot.app || undefined}
			style={
				{
					...terminalThemeVars(termWrap),
					...(termWrap?.terminal?.options?.fontFamily
						? { "--term-font-family": termWrap.terminal.options.fontFamily }
						: {}),
					...(covered ? {} : { pointerEvents: "none" as const }),
				} as CSSProperties
			}
		>
			{showWelcome &&
				createPortal(
					showAquarium ? (
						<AmbientTank
							container={termWrap.connectElem}
							dark={snapshot.dark}
							reduceMotion={snapshot.reduceMotion}
							visible={snapshot.visible}
						/>
					) : (
						<WelcomeArt dark={snapshot.dark} reduceMotion={snapshot.reduceMotion} visible={snapshot.visible} />
					),
					termWrap.connectElem,
				)}
			{tabs.length > 1 ? (
				<div
					className="tsp-surface-tabs"
					role="tablist"
					aria-label={t("tsp.pages")}
					style={covered ? undefined : { pointerEvents: "auto" }}
				>
					{tabs.map(surface => (
						<span key={surface.id} className="tsp-surface-tab-group">
							<button
								type="button"
								role="tab"
								aria-selected={surface.id === visible?.id}
								className="tsp-surface-tab"
								onClick={() => host.activateSurface(surface.id)}
							>
								{title(surface)}
							</button>
							{surface.mode !== "inline" && (
								<button
									type="button"
									className="tsp-surface-tab-detach"
									aria-label={t("tsp.openPageInPane", { title: title(surface) })}
									title={t("tsp.openPageInPane", { title: title(surface) })}
									onClick={() => {
										if (opening.current) return;
										opening.current = true;
										fireAndForget(async () => {
											try {
												await createBlockSplitHorizontally(
													{
														meta: {
															view: "tsp",
															"tsp:host": termWrap.blockId,
															"tsp:surface": surface.id,
														},
													},
													termWrap.blockId,
													"after",
												);
											} finally {
												opening.current = false;
											}
										});
									}}
								>
									⧉
								</button>
							)}
						</span>
					))}
				</div>
			) : null}
			{surfaces.map(surface => {
				const paneVisible = readOnly ? true : surface === visible;
				const anchored = !covered;
				const anchorTop = anchored ? termWrap.getTspSurfaceAnchorTop(surface.id) : undefined;
				return (
					<div
						key={surface.id}
						className={`tsp-pane-surface${anchored ? " tsp-pane-surface-anchored" : ""}${surface.kept ? " tsp-pane-surface-kept" : ""}`}
						data-tsp-surface-id={surface.id}
						data-tsp-surface-mode={surface.mode}
						data-tsp-kept={surface.kept ? "true" : "false"}
						data-surface={surface.role || undefined}
						data-app={snapshot.app || undefined}
						hidden={!paneVisible}
						style={anchored ? anchoredPaneStyle(anchorTop) : undefined}
					>
						<SourceSurface
							surface={surface}
							host={host}
							termWrap={termWrap}
							focused={readOnly ? false : focused}
							visible={paneVisible}
							interactive={!readOnly && surface === active}
							readOnly={readOnly}
							empty={showWelcome}
							transparency={transparency}
							snapshot={snapshot}
						/>
					</div>
				);
			})}
		</div>
	);
}

function SourceSurface({
	surface,
	host,
	termWrap,
	focused,
	visible,
	interactive,
	readOnly,
	empty,
	transparency,
	snapshot,
}: {
	surface: TspSurfaceSnapshot;
	host: TspHost;
	termWrap: TermWrap;
	focused: boolean;
	visible: boolean;
	interactive: boolean;
	readOnly?: boolean;
	empty: boolean;
	transparency?: number;
	snapshot: TspHostSnapshot;
}) {
	const doc = useMemo(() => toTspDocument(surface), [surface]);
	const conversation =
		surface.mode === "inline" &&
		(surface.chat === true || surface.role === AMBIENT_SESSION_ROLE || surface.role === "omp.session");
	// Integration note (renderer agent): once `TspSurface` accepts the optional
	// surfaceRole/surfaceApp/surfaceChat/surfaceMode/surfaceKept props, pass:
	//   surfaceRole={surface.role} surfaceApp={snapshot.app} surfaceChat={conversation}
	//   surfaceMode={surface.mode} surfaceKept={surface.kept}
	// The wrapper attributes in TspSurfaceMountView already carry the same data.
	const onEvent = (event: TspSurfaceEvent): void => {
		if (
			readOnly ||
			event.ev === "editor" ||
			surface.listen === false ||
			host.getSnapshot().activeSurfaceId !== surface.id
		)
			return;
		const send = () => host.sendEvent({ ...event, sf: surface.id });
		if (
			conversation &&
			event.ev === "action" &&
			event.act === "submit" &&
			doc.nodes.get(event.id)?.props.role === "zeta.composer.send"
		) {
			termWrap.focusInput(true);
			termWrap.afterPaste(send);
		} else send();
	};
	return (
		<TspSurface
			doc={doc}
			conversation={conversation}
			visible={visible}
			interactive={interactive}
			readOnly={readOnly}
			settings={snapshot.settings}
			className={conversation ? (empty ? "tsp-conversation tsp-conversation-empty" : "tsp-conversation") : undefined}
			blobs={host.getBlobs()}
			focusedId={surface.focusedId}
			focusEnabled={focused && !readOnly}
			features={snapshot.features}
			transparency={transparency}
			pasteToField={!readOnly && surface.listen !== false && host.supportsSurfaceInput()}
			onEvent={onEvent}
			onKeySequence={
				readOnly || surface.listen === false
					? undefined
					: seq => {
							if (host.getSnapshot().activeSurfaceId !== surface.id) return;
							if (seq === "\r") termWrap.afterPaste(() => host.sendKey(surface.id, seq));
							else host.sendKey(surface.id, seq);
						}
			}
			font={surface.font}
			dark={snapshot.dark}
			reduceMotion={snapshot.reduceMotion}
			styles={surface.styles}
			closable={!readOnly && surface.closable}
			onClose={readOnly ? undefined : () => host.closeSurface(surface.id)}
		/>
	);
}
