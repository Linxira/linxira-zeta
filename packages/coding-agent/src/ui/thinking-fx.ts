/**
 * The thinking-effort element effect (`theme.thinkingFx`).
 *
 * The setting is registered in `modes/settings.ts`; its `effect(...)` writes
 * the selected element into the reactive signal below. The model picker and
 * composer effort nodes read it while building TSP props, so the native TSP
 * renderer draws the element slider and border scene and older guests or an
 * Off setting leave every prop absent.
 */
import { signal } from "@linxiraos/pi-tui/reactive";
import type { TspThinkingFx } from "@linxiraos/pi-wire";

/** Selectable element tokens in display order; `off` is the standard UI. */
export const THINKING_FX_ELEMENTS: readonly TspThinkingFx[] = ["off", "earth", "water", "fire", "air", "lightning"];

const active = signal<TspThinkingFx>("off");

/** Normalize any configured value to a known element token (unknown → off). */
export function normalizeThinkingFx(value: unknown): TspThinkingFx {
	if (typeof value !== "string") return "off";
	const token = value.trim().toLowerCase();
	return (THINKING_FX_ELEMENTS as readonly string[]).includes(token) ? (token as TspThinkingFx) : "off";
}

/** Apply the setting value; unknown/blank values fall back to off. */
export function setThinkingFxElement(value: unknown): void {
	active.set(normalizeThinkingFx(value));
}

/** The active element token (reactive). */
export function currentThinkingFxElement(): TspThinkingFx {
	return active();
}

/** The optional TSP prop value: undefined when off so off documents are unchanged. */
export function thinkingFxProp(): TspThinkingFx | undefined {
	const value = active();
	return value === "off" ? undefined : value;
}
