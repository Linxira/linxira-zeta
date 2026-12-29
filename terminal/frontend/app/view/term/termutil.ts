// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

export const DefaultTermTheme = "default";
export const DefaultDarkTermTheme = "default-dark";
export const DefaultLightTermTheme = "default-light";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import {
    parseThemePreference,
    resolveThemePreference,
    systemPrefersDark,
    windowSettingsRecord,
} from "@/app/theme-window";
import * as TermTypes from "@xterm/xterm";
import { colord } from "colord";

export type GenClipboardItem = { text?: string; image?: Blob };

export function trimTerminalSelection(text: string): string {
    return text
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n");
}

export function normalizeCursorStyle(cursorStyle: string): TermTypes.Terminal["options"]["cursorStyle"] {
    if (cursorStyle === "underline" || cursorStyle === "bar") {
        return cursorStyle;
    }
    return "block";
}

/** Apply pane transparency to a color once, clamped to 0..1. */
export function applyTransparencyToColor(hexColor: string, transparency: number): string {
    if (!hexColor) return hexColor;
    const parsed = colord(hexColor);
    if (!parsed.isValid()) return hexColor;
    const alpha = Math.max(0, Math.min(1, 1 - (Number.isFinite(transparency) ? transparency : 0)));
    return parsed.alpha(alpha).toHex();
}

function prefersDarkAppearance(fullConfig?: FullConfigType): boolean {
    try {
        if (fullConfig) {
            const preference = parseThemePreference(windowSettingsRecord(fullConfig.settings)["window:theme"]);
            if (preference !== "system") {
                return resolveThemePreference(preference, true) === "dark";
            }
        }
        if (typeof document !== "undefined") {
            const bodyScheme = document.body?.dataset?.colorscheme;
            if (bodyScheme === "dark") return true;
            if (bodyScheme === "light") return false;
            const rootTheme = document.documentElement?.dataset?.theme;
            if (rootTheme === "dark") return true;
            if (rootTheme === "light") return false;
        }
        return systemPrefersDark();
    } catch {
        return true;
    }
}

/** Built-in default theme for the app appearance: light or dark. */
export function resolveDefaultTermTheme(dark: boolean = prefersDarkAppearance()): string {
    return dark ? DefaultDarkTermTheme : DefaultLightTermTheme;
}

/** Resolve a stored theme name, treating unset/"default" as appearance-driven. */
export function resolveTermThemeName(
    fullConfig: FullConfigType,
    themeName?: string | null,
    dark?: boolean
): string {
    const themes = fullConfig?.termthemes ?? {};
    const trimmed = typeof themeName === "string" ? themeName.trim() : "";
    if (trimmed && trimmed !== DefaultTermTheme && themes[trimmed]) {
        return trimmed;
    }
    const preferred = resolveDefaultTermTheme(dark ?? prefersDarkAppearance(fullConfig));
    if (themes[preferred]) return preferred;
    if (themes[DefaultDarkTermTheme]) return DefaultDarkTermTheme;
    const first = Object.keys(themes).sort(
        (a, b) => (themes[a]["display:order"] ?? 0) - (themes[b]["display:order"] ?? 0)
    )[0];
    return first ?? preferred;
}

// returns (theme, opaque bgcolor)
//
// xterm's own background is always transparent so the block background (which
// owns pane transparency) shows through. The returned bgcolor is the theme's
// opaque background: TSP hello and appearance detection need a stable color,
// and applying transparency here as well as on the block/TSP surface is the
// double-transparency bug. Selection keeps its own alpha.
const EMPTY_TERM_THEME: TermThemeType = {
    "display:name": "",
    "display:order": 0,
    black: "",
    red: "",
    green: "",
    yellow: "",
    blue: "",
    magenta: "",
    cyan: "",
    white: "",
    brightBlack: "",
    brightRed: "",
    brightGreen: "",
    brightYellow: "",
    brightBlue: "",
    brightMagenta: "",
    brightCyan: "",
    brightWhite: "",
    gray: "",
    cmdtext: "",
    foreground: "",
    selectionBackground: "",
    background: "",
    cursor: "",
};

export function computeTheme(
    fullConfig: FullConfigType,
    themeName: string,
    _termTransparency?: number,
    dark?: boolean
): [TermThemeType, string] {
    const resolved = resolveTermThemeName(fullConfig, themeName, dark);
    const theme: TermThemeType = fullConfig?.termthemes?.[resolved] ?? EMPTY_TERM_THEME;
    const themeCopy = { ...theme };
    const bgcolor = themeCopy.background || "#00000000";
    themeCopy.background = "#00000000";
    return [themeCopy, bgcolor];
}

export const MIME_TO_EXT: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/bmp": "bmp",
    "image/svg+xml": "svg",
    "image/tiff": "tiff",
    "image/heic": "heic",
    "image/heif": "heif",
    "image/avif": "avif",
    "image/x-icon": "ico",
    "image/vnd.microsoft.icon": "ico",
};

/**
 * Creates a temporary file from a Blob (typically an image).
 * Validates size, generates a unique filename, saves to temp directory,
 * and returns the file path.
 *
 * @param blob - The Blob to save
 * @returns The path to the created temporary file
 * @throws Error if blob is too large (>5MB) or data URL is invalid
 */
export async function createTempFileFromBlob(blob: Blob): Promise<string> {
    // Check size limit (5MB)
    if (blob.size > 5 * 1024 * 1024) {
        throw new Error("Image too large (>5MB)");
    }

    // Get file extension from MIME type
    if (!blob.type.startsWith("image/") || !MIME_TO_EXT[blob.type]) {
        throw new Error(`Unsupported or invalid image type: ${blob.type}`);
    }
    const ext = MIME_TO_EXT[blob.type];

    // Generate unique filename with timestamp and random component
    const timestamp = Date.now();
    const random = Math.random().toString(36).substring(2, 8);
    const filename = `waveterm_paste_${timestamp}_${random}.${ext}`;

    const reader = new FileReader();
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("Unable to encode clipboard image"));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
    const encoded = await promise;

    // Write image to temp file and get path
    const tempPath = await RpcApi.WriteTempFileCommand(TabRpcClient, {
        filename,
        data64: encoded.slice(encoded.indexOf(",") + 1),
    });

    return tempPath;
}

/** Snapshot a paste during dispatch, preferring actual image files over their text aliases. */
export function terminalClipboardItems(clipboard: DataTransfer): GenClipboardItem[] {
    const images: GenClipboardItem[] = [];
    for (const item of clipboard.items) {
        if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
        const image = item.getAsFile();
        if (image) images.push({ image });
    }
    if (images.length > 0) return images;
    const plain = clipboard.types.find(type => type === "text" || type.startsWith("text/plain"));
    const html = clipboard.types.find(type => type.startsWith("text/html"));
    let text = clipboard.getData(plain ?? "text/plain");
    if (!text && html) text = new DOMParser().parseFromString(clipboard.getData(html), "text/html").body.textContent ?? "";
    return text ? [{ text }] : [];
}

/**
 * Converts terminal buffer lines to text, properly handling wrapped lines.
 * Wrapped lines (long lines split across multiple buffer rows) are concatenated
 * without adding newlines between them, while preserving actual line breaks.
 *
 * @param buffer - The xterm.js buffer to extract lines from
 * @param startIndex - Starting buffer index (inclusive, 0-based)
 * @param endIndex - Ending buffer index (exclusive, 0-based)
 * @returns Array of logical lines (with wrapped lines concatenated)
 */
export function bufferLinesToText(buffer: TermTypes.IBuffer, startIndex: number, endIndex: number): string[] {
    const lines: string[] = [];
    let currentLine = "";
    let isFirstLine = true;

    // Clamp indices to valid buffer range to avoid out-of-bounds access on the
    // underlying circular buffer, which could return stale/wrong data.
    const clampedStart = Math.max(0, Math.min(startIndex, buffer.length));
    const clampedEnd = Math.max(0, Math.min(endIndex, buffer.length));

    for (let i = clampedStart; i < clampedEnd; i++) {
        const line = buffer.getLine(i);
        if (line) {
            const lineText = line.translateToString(true);
            // If this line is wrapped (continuation of previous line), concatenate without newline
            if (line.isWrapped && !isFirstLine) {
                currentLine += lineText;
            } else {
                // This is a new logical line
                if (!isFirstLine) {
                    lines.push(currentLine);
                }
                currentLine = lineText;
                isFirstLine = false;
            }
        }
    }

    // Don't forget the last line
    if (!isFirstLine) {
        lines.push(currentLine);
    }

    // Trim trailing blank lines only when the requested range extends to the
    // actual end of the buffer.  A terminal allocates a fixed number of rows
    // (e.g. 80) but only the first few may contain real content; the rest are
    // empty placeholder rows.  We strip those so callers don't receive a wall
    // of empty strings.
    //
    // Crucially, if the caller requested a specific sub-range (e.g. lines
    // 100-150) and lines 140-150 happen to be blank, those blanks are
    // intentional and must NOT be removed.  We only trim when the range
    // reaches the very end of the buffer.
    if (clampedEnd >= buffer.length) {
        while (lines.length > 0 && lines[lines.length - 1] === "") {
            lines.pop();
        }
    }

    return lines;
}

export function isLikelyOnSameHost(lastCommand: string): boolean {
    if (lastCommand == null) {
        return true;
    }
    const cmd = lastCommand.trimStart();
    return !cmd.startsWith("ssh ");
}

export function quoteForPosixShell(filePath: string): string {
    return "'" + filePath.replace(/'/g, "'\\''") + "'";
}
