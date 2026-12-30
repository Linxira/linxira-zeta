// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Picker fit classes from the measured sheet width and its props. */

export interface PickerFitInput {
	/** Measured picker width in CSS px; undefined before the first measure. */
	readonly width?: number;
	readonly preview?: unknown;
	readonly previewPlacement: "side" | "below" | "none" | "aside";
	readonly hasPreview: boolean;
	readonly anchorKind: "composer" | "caret" | "none";
	readonly actions: readonly { readonly keys?: readonly string[] }[];
	readonly flowUp: boolean;
}

/**
 * Width-dependent classes the picker sheet carries, mirroring upstream's
 * `fit.rs`: narrow rows, folded action keys, hidden preview and anchored
 * placement hooks.
 */
export function pickerFitClasses(input: PickerFitInput): string[] {
	const classes: string[] = [];
	const width = input.width;
	if (input.flowUp) classes.push("tsp-picker-flow-up");
	if (input.anchorKind === "composer") classes.push("tsp-picker-at-composer");
	if (input.anchorKind !== "none") classes.push("tsp-picker-moored");
	if (width === undefined) return classes;
	if (width < 480) classes.push("tsp-picker-narrow");
	if (input.hasPreview && width < 720) classes.push("tsp-picker-pv-hide");
	if (input.preview === "below" && width < 720) classes.push("tsp-picker-pv-below-auto");
	const keys = input.actions.flatMap(action => action.keys ?? []).map(key => key.toLowerCase());
	if (width < 640 && keys.length > 0) classes.push("tsp-picker-fold-keys");
	if (width < 560 && keys.some(key => key === "esc" || key === "escape")) {
		classes.push("tsp-picker-fold-esc");
	}
	if (input.anchorKind === "caret" && width < 480) classes.push("tsp-picker-drop");
	if (input.previewPlacement === "aside" && width < 900) classes.push("tsp-picker-aside-l");
	return classes;
}
