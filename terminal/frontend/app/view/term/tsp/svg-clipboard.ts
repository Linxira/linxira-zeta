// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/** Clipboard helpers for TSP Markdown blocks, SVG figures and Mermaid diagrams. */

export type SvgImageMime = "image/png" | "image/jpeg";

export async function copyPlainText(text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
}

function svgSize(svg: string): { width: number; height: number } {
    const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    const viewBox = root.getAttribute("viewBox");
    if (viewBox) {
        const parts = viewBox
            .trim()
            .split(/[\s,]+/)
            .map(Number);
        if (parts.length === 4 && parts.every((value) => Number.isFinite(value))) {
            const width = Math.abs(parts[2]!);
            const height = Math.abs(parts[3]!);
            if (width > 0 && height > 0) return { width, height };
        }
    }
    const width = Number.parseFloat(root.getAttribute("width") ?? "");
    const height = Number.parseFloat(root.getAttribute("height") ?? "");
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        return { width, height };
    }
    return { width: 640, height: 480 };
}

/** Rasterize one SVG source to a PNG/JPG blob in the browser. */
export async function svgToBitmapBlob(svg: string, mime: SvgImageMime): Promise<Blob> {
    const prepared = /^\s*<svg[\s>]/i.test(svg) ? svg : `<svg xmlns="http://www.w3.org/2000/svg">${svg}</svg>`;
    const size = svgSize(prepared);
    const maxEdge = 2048;
    const scale = Math.min(1, maxEdge / Math.max(size.width, size.height));
    const width = Math.max(1, Math.round(size.width * scale));
    const height = Math.max(1, Math.round(size.height * scale));
    const url = URL.createObjectURL(new Blob([prepared], { type: "image/svg+xml;charset=utf-8" }));
    try {
        const image = new Image();
        image.decoding = "async";
        const loaded = Promise.withResolvers<void>();
        image.onload = () => loaded.resolve();
        image.onerror = () => loaded.reject(new Error("SVG image could not be loaded"));
        image.src = url;
        await loaded.promise;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable");
        if (mime === "image/jpeg") {
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, width, height);
        }
        context.drawImage(image, 0, 0, width, height);
        const encoded = Promise.withResolvers<Blob | null>();
        canvas.toBlob((blob) => encoded.resolve(blob), mime, 0.92);
        const blob = await encoded.promise;
        if (!blob) throw new Error("Image encoding failed");
        return blob;
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** Copy SVG as a clipboard bitmap; falls back to the SVG source when image clipboard is unavailable. */
export async function copySvgBitmap(svg: string, mime: SvgImageMime): Promise<void> {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        await copyPlainText(svg);
        return;
    }
    const blob = await svgToBitmapBlob(svg, mime);
    await navigator.clipboard.write([new ClipboardItem({ [mime]: blob })]);
}
