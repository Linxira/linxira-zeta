// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { atom } from "jotai";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { t } from "../../i18n";

vi.mock("@/app/modals/modal", () => ({
    FlexiModal: ({ children }: { children?: React.ReactNode }) => <div data-testid="flexi-modal">{children}</div>,
}));
vi.mock("@/app/store/modalmodel", () => ({ modalsModel: { popModal: vi.fn() } }));
vi.mock("@/app/view/waveconfig/settingscontent", () => ({
    SettingsContent: () => <div data-testid="settings-content" />,
}));
vi.mock("@/app/view/waveconfig/waveconfig", () => ({
    WaveConfigView: () => <div data-testid="waveconfig-view" />,
}));
vi.mock("@/app/waveenv/waveenv", () => ({
    useWaveEnv: () => ({}),
}));
vi.mock("@/app/view/waveconfig/waveconfig-model", () => ({
    WaveConfigViewModel: class {
        selectedFileAtom = atom(null);
        activeTabAtom = atom<"visual" | "json">("visual");
        getConfigFiles = () => [];
        confirmDiscardChanges = () => true;
        loadFile = async () => {};
    },
}));

import { SettingsModal } from "./settingsmodal";

describe("SettingsModal shell", () => {
    it("renders one header with no duplicated settings/agents tabs", () => {
        const markup = renderToStaticMarkup(<SettingsModal />);
        expect(markup).toContain('data-testid="settings-modal"');
        expect(markup).toContain('role="dialog"');
        expect(markup).toContain(t("settings.title"));
        expect(markup).not.toContain(t("settings.agents.title"));
        expect((markup.match(/aria-label="Zeta Config"/g) ?? []).length).toBe(1);
        expect(markup).toContain('data-testid="settings-content"');
        expect(markup).not.toContain('data-testid="waveconfig-view"');
        expect((markup.match(/<aside/g) ?? []).length).toBe(0);
    });
});
