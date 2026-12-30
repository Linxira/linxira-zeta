/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Working mode: the first-run choice between Team mode (one chat box where the
 * main agent dispatches a team) and Simple mode (a plain coding agent). Team is
 * recommended for new profiles; either choice can be changed later in
 * /settings or with `/team on|off`.
 */
import "../../styles/setup";
import type { SetupScene } from "../types";
import { ChoiceList, ChoiceModel } from "./choice";

type WorkingMode = "team" | "simple";

export const workingModeScene: SetupScene = {
	id: "working-mode",
	title: "Choose how zeta works",
	subtitle: "Team mode is recommended for new profiles: one chat box, the main agent dispatches a team.",
	step: "Mode",
	minVersion: 4,
	freshOnly: true,
	mount(context) {
		const model = new ChoiceModel<WorkingMode>({
			context,
			choices: [
				{
					value: "team",
					label: "1 Team mode (recommended)",
					detail: "Start in Team mode with the Team chat surface and Team Hub; /team off returns to Simple mode",
				},
				{
					value: "simple",
					label: "2 Simple mode",
					detail: "Start as a plain coding agent; enable Team later with /team on or startup.teamMode",
				},
			],
			// New profiles default to the recommended Team choice; re-running setup
			// on an existing profile keeps its configured value.
			initial: context.host.freshProfile === true || context.host.teamMode === "on" ? "team" : "simple",
			commit: mode => context.host.saveTeamMode(mode === "team" ? "on" : "off"),
		});
		return {
			body: (
				<col
					role="zeta.setup.working-mode"
					gap="sm"
					term={() => ({ maxLines: context.maxLines() })}
					onKey={key => model.key(key)}
				>
					<text
						wrap="word"
						spans={[
							{
								s: "muted",
								t: "Team mode opens a WeChat-like Team chat surface: the main agent dispatches workers for you. Simple mode stays available and can be selected again in /settings.",
							},
						]}
					/>
					<ChoiceList model={model} />
				</col>
			),
			wheel: delta => model.move(delta, false),
		};
	},
};
