/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The OpenCode-style start screen (`zeta.start.screen`): centered logo, the
 * version/update line beneath it, the live composer in the selected editor-bar
 * shape (with its model/mode row), shortcut hints, transient status, and the
 * bottom row holding the clickable working directory. With an offered update,
 * clicking the version line installs the new version; otherwise it checks for
 * one.
 *
 * The terminal look (`../styles/start-screen`) paints the centered layout
 * around the live composer node. Natively Tern draws the transcript welcome
 * card as the first screen's hero and keeps the ordinary composer in the
 * dock, so this wrapper is terminal-only: it must not add a second hero,
 * context row, or meta row to the native tree.
 */
import { type Accessor, type JSXNode, type UiNode } from "@linxiraos/pi-tui";
import "../styles/start-screen";
import {
	START_EFFORT_ACTION,
	START_GIT_ACTION,
	START_MODEL_ACTION,
	START_PATH_ACTION,
	START_VERSION_ACTION,
	type StartScreenLook,
} from "../../modes/view-model/start-screen";

export interface StartScreenProps {
	/** The live composer node; the only child the terminal painter lays out. */
	readonly composer: UiNode;
	readonly look: Accessor<StartScreenLook>;
	onOpenWorkdir?: () => void;
	onActivateVersion?: () => void;
	onSwitchModel?: () => void;
	onCycleEffort?: () => void;
	onOpenGit?: () => void;
}

export function StartScreen(props: StartScreenProps): JSXNode {
	return (
		<col
			role="zeta.start.screen"
			grow={1}
			term={props.look}
			onAction={act => {
				if (act === START_PATH_ACTION) props.onOpenWorkdir?.();
				else if (act === START_VERSION_ACTION) props.onActivateVersion?.();
				else if (act === START_MODEL_ACTION) props.onSwitchModel?.();
				else if (act === START_EFFORT_ACTION) props.onCycleEffort?.();
				else if (act === START_GIT_ACTION) props.onOpenGit?.();
			}}
		>
			{props.composer}
		</col>
	);
}
