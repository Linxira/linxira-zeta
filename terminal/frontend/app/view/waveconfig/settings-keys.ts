// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

/**
 * Pure keyboard helpers for the settings surface. Kept free of React/DOM so
 * modal escape behavior, search shortcuts, page navigation and focus cycling
 * are directly testable in the node test environment.
 */

export type SettingsModalKeyAction = "clear-search" | "close" | "focus-search" | "close-window" | "none";

export interface SettingsModalKeyEvent {
    key: string;
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
}

/**
 * Resolve a modal-level key press:
 * - Escape clears an active search first, then closes the modal.
 * - Cmd/Ctrl+F focuses the settings search input.
 * - Cmd/Ctrl+W closes the settings modal instead of a block behind it.
 */
export function settingsModalKeyAction(event: SettingsModalKeyEvent, query: string): SettingsModalKeyAction {
    if (event.key === "Escape") {
        return query.trim().length > 0 ? "clear-search" : "close";
    }
    const primary = Boolean(event.metaKey || event.ctrlKey);
    if (!primary || event.altKey) return "none";
    const key = event.key.toLowerCase();
    if (key === "f") return "focus-search";
    if (key === "w") return "close-window";
    return "none";
}

export interface SettingsInputKeyEvent {
    key: string;
    stopPropagation(): void;
    preventDefault(): void;
    nativeEvent?: { stopImmediatePropagation?: () => void };
}

/**
 * Text/number/string-list field key handling. Escape resets the draft and
 * consumes the event so it never reaches the modal/window Escape handler.
 * Returns true when the key was handled.
 */
export function handleSettingsInputKeyDown(
    event: SettingsInputKeyEvent,
    resetDraft: () => void,
    commitDraft: () => void
): boolean {
    if (event.key === "Enter") {
        commitDraft();
        return true;
    }
    if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
        event.nativeEvent?.stopImmediatePropagation?.();
        resetDraft();
        return true;
    }
    return false;
}

/** Next page id for arrow/Home/End navigation in the settings page list. */
export function nextSettingsPageId(
    current: string,
    key: string,
    pageIds: readonly string[]
): string | null {
    if (pageIds.length === 0) return null;
    const index = Math.max(0, pageIds.indexOf(current));
    switch (key) {
        case "ArrowDown":
        case "ArrowRight":
            return pageIds[(index + 1) % pageIds.length];
        case "ArrowUp":
        case "ArrowLeft":
            return pageIds[(index - 1 + pageIds.length) % pageIds.length];
        case "Home":
            return pageIds[0];
        case "End":
            return pageIds[pageIds.length - 1];
        default:
            return null;
    }
}

/**
 * Compute the next focusable index for Tab/Shift+Tab inside a trapped modal.
 * Returns null when focus is outside the trap and should move to the first
 * (or last, for Shift+Tab) element.
 */
export function trapFocusIndex(currentIndex: number, count: number, shift: boolean): number | null {
    if (count <= 0) return null;
    if (currentIndex < 0 || currentIndex >= count) {
        return shift ? count - 1 : 0;
    }
    if (shift) {
        return (currentIndex - 1 + count) % count;
    }
    return (currentIndex + 1) % count;
}
