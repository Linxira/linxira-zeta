// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Avatar sizing, initials and seed-gradient helpers shared by `avatar(s)` and picker marks. */

export type AvatarSize = "xs" | "sm" | "md" | "lg";

/** The `s-<size>` class of an avatar size; unknown values read as `md`. */
export function avatarSizeClass(size: unknown): `s-${AvatarSize}` {
	if (size === "xs" || size === "sm" || size === "lg") return `s-${size}`;
	return "s-md";
}

/** The avatar variant (`circle` default, `square` when asked). */
export function avatarVariant(value: unknown): "circle" | "square" {
	return value === "square" ? "square" : "circle";
}

/** A stable 0–359 hue for a seed string. */
export function avatarHue(seed: string): number {
	let hash = 0;
	for (let index = 0; index < seed.length; index++) hash = (hash * 31 + seed.charCodeAt(index)) % 360;
	return hash;
}

/** Initials for a display name: two words -> first letters, one word -> first two chars. */
export function avatarInitials(text: string): string {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const label =
		words.length > 1
			? words
					.slice(0, 2)
					.map(part => part[0] ?? "")
					.join("")
			: (words[0]?.slice(0, 2) ?? "");
	return label.toUpperCase();
}

/** How many stack faces show before `+N`; a lone hidden avatar shows itself instead of `+1`. */
export function avatarStackShown(count: number, max: unknown): number {
	const total = Math.max(0, Math.floor(count));
	const limit =
		typeof max === "number" && Number.isFinite(max) && max >= 1 ? Math.min(total, Math.floor(max)) : total;
	if (limit < total && total === limit + 1) return total;
	return limit;
}
