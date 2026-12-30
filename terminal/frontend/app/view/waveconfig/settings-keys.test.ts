// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import {
    handleSettingsInputKeyDown,
    nextSettingsPageId,
    settingsModalKeyAction,
    trapFocusIndex,
} from "./settings-keys";

describe("settings modal keyboard contract", () => {
    it("Escape clears an active search before closing the modal", () => {
        expect(settingsModalKeyAction({ key: "Escape" }, "glass")).toBe("clear-search");
        expect(settingsModalKeyAction({ key: "Escape" }, "  ")).toBe("close");
        expect(settingsModalKeyAction({ key: "Escape" }, "")).toBe("close");
    });

    it("Cmd/Ctrl+F focuses settings search and Cmd/Ctrl+W closes only the modal", () => {
        expect(settingsModalKeyAction({ key: "f", metaKey: true }, "")).toBe("focus-search");
        expect(settingsModalKeyAction({ key: "F", ctrlKey: true }, "glass")).toBe("focus-search");
        expect(settingsModalKeyAction({ key: "w", metaKey: true }, "")).toBe("close-window");
        expect(settingsModalKeyAction({ key: "w", ctrlKey: true }, "")).toBe("close-window");
        expect(settingsModalKeyAction({ key: "f", altKey: true, metaKey: true }, "")).toBe("none");
        expect(settingsModalKeyAction({ key: "f" }, "")).toBe("none");
    });

    it("Escape in a text field resets the draft and stops propagation", () => {
        const reset = vi.fn();
        const commit = vi.fn();
        const stopPropagation = vi.fn();
        const preventDefault = vi.fn();
        const stopImmediatePropagation = vi.fn();
        const handled = handleSettingsInputKeyDown(
            { key: "Escape", stopPropagation, preventDefault, nativeEvent: { stopImmediatePropagation } },
            reset,
            commit
        );
        expect(handled).toBe(true);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
        expect(reset).toHaveBeenCalledTimes(1);
        expect(commit).not.toHaveBeenCalled();
    });

    it("Enter commits the draft and other keys pass through", () => {
        const reset = vi.fn();
        const commit = vi.fn();
        const event = { key: "Enter", stopPropagation: vi.fn(), preventDefault: vi.fn() };
        expect(handleSettingsInputKeyDown(event, reset, commit)).toBe(true);
        expect(commit).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).not.toHaveBeenCalled();

        const other = { key: "a", stopPropagation: vi.fn(), preventDefault: vi.fn() };
        expect(handleSettingsInputKeyDown(other, reset, commit)).toBe(false);
        expect(other.stopPropagation).not.toHaveBeenCalled();
    });
});

describe("settings navigation and focus trap", () => {
    const pages = ["general", "appearance", "terminal", "advanced"];

    it("moves through pages with arrows, Home and End, wrapping at edges", () => {
        expect(nextSettingsPageId("general", "ArrowDown", pages)).toBe("appearance");
        expect(nextSettingsPageId("general", "ArrowRight", pages)).toBe("appearance");
        expect(nextSettingsPageId("general", "ArrowUp", pages)).toBe("advanced");
        expect(nextSettingsPageId("terminal", "ArrowLeft", pages)).toBe("appearance");
        expect(nextSettingsPageId("advanced", "ArrowDown", pages)).toBe("general");
        expect(nextSettingsPageId("terminal", "Home", pages)).toBe("general");
        expect(nextSettingsPageId("general", "End", pages)).toBe("advanced");
        expect(nextSettingsPageId("general", "Enter", pages)).toBeNull();
    });

    it("wraps Tab focus at both ends and recovers focus outside the trap", () => {
        expect(trapFocusIndex(0, 3, true)).toBe(2);
        expect(trapFocusIndex(2, 3, false)).toBe(0);
        expect(trapFocusIndex(1, 3, false)).toBe(2);
        expect(trapFocusIndex(-1, 3, false)).toBe(0);
        expect(trapFocusIndex(-1, 3, true)).toBe(2);
        expect(trapFocusIndex(0, 0, false)).toBeNull();
    });
});
