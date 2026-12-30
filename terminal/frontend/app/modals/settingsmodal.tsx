// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { FlexiModal } from "@/app/modals/modal";
import { modalsModel } from "@/app/store/modalmodel";
import { SettingsContent } from "@/app/view/waveconfig/settingscontent";
import { settingsModalKeyAction, trapFocusIndex } from "@/app/view/waveconfig/settings-keys";
import { WaveConfigView } from "@/app/view/waveconfig/waveconfig";
import { WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { t, useI18n } from "../../i18n";

interface SettingsModalProps {
    initialFile?: string;
}

const SETTINGS_MODAL_BLOCK_ID = "settings-modal";
const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function handleModalTab(event: React.KeyboardEvent<HTMLDivElement>, container: HTMLDivElement | null) {
    if (!container) return;
    const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (nodes.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    const currentIndex = active ? nodes.indexOf(active) : -1;
    const shouldWrap =
        currentIndex < 0 ||
        (event.shiftKey && currentIndex === 0) ||
        (!event.shiftKey && currentIndex === nodes.length - 1);
    if (!shouldWrap) return;
    const next = trapFocusIndex(currentIndex, nodes.length, event.shiftKey);
    if (next == null) return;
    event.preventDefault();
    nodes[next]?.focus();
}

const SettingsModal = ({ initialFile }: SettingsModalProps) => {
    useI18n();
    const env = useWaveEnv();
    const modelRef = useRef<WaveConfigViewModel | null>(null);
    const blockRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const modalRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    if (modelRef.current == null) {
        modelRef.current = new WaveConfigViewModel({
            blockId: null,
            nodeModel: null,
            tabModel: null,
            waveEnv: env,
            initialFile,
        });
    }
    const model = modelRef.current;
    const selectedFile = useAtomValue(model.selectedFileAtom);
    const activeTab = useAtomValue(model.activeTabAtom);
    const setActiveTab = useSetAtom(model.activeTabAtom);
    const [query, setQuery] = useState("");

    const viewingSettings =
        selectedFile == null || (selectedFile.path === "settings.json" && activeTab === "visual");

    const closeModal = useCallback(() => modalsModel.popModal(), []);

    useEffect(() => {
        const previous = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
        return () => {
            previous?.focus?.();
        };
    }, []);

    useEffect(() => {
        if (typeof document === "undefined") return;
        if (viewingSettings) {
            searchRef.current?.focus();
        } else {
            closeRef.current?.focus();
        }
    }, [viewingSettings]);

    const handleBack = () => {
        if (typeof model.confirmDiscardChanges === "function" && !model.confirmDiscardChanges()) return;
        const settingsFile = model.getConfigFiles?.().find((file) => file.path === "settings.json");
        if (settingsFile && typeof model.loadFile === "function") {
            void model.loadFile(settingsFile);
        }
        setActiveTab("visual");
        setQuery("");
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "Tab") {
            handleModalTab(event, modalRef.current);
            return;
        }
        const action = settingsModalKeyAction(event, query);
        if (action === "none") return;
        event.preventDefault();
        event.stopPropagation();
        switch (action) {
            case "clear-search":
                setQuery("");
                requestAnimationFrame(() => searchRef.current?.focus());
                break;
            case "close":
                closeModal();
                break;
            case "focus-search":
                if (viewingSettings) {
                    searchRef.current?.focus();
                } else {
                    handleBack();
                    setTimeout(() => searchRef.current?.focus(), 0);
                }
                break;
            case "close-window":
                closeModal();
                break;
        }
    };

    const headerTitle = viewingSettings
        ? t("settings.title")
        : selectedFile?.path === "settings.json"
          ? t("settings.rawJson")
          : (selectedFile?.name ?? t("settings.title"));

    return (
        <FlexiModal
            className="w-[1120px] max-w-[96vw] h-[700px] max-h-[90vh] !p-0 overflow-hidden"
            onClickBackdrop={closeModal}
        >
            <div
                ref={modalRef}
                role="dialog"
                aria-modal="true"
                aria-label={t("settings.title")}
                data-testid="settings-modal"
                className="flex flex-col w-full h-full min-h-0"
                onKeyDown={handleKeyDown}
            >
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-border shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                        {!viewingSettings && (
                            <button
                                type="button"
                                onClick={handleBack}
                                aria-label={t("settings.backToSettings")}
                                title={t("settings.backToSettings")}
                                className="w-8 h-8 flex items-center justify-center rounded text-secondary hover:bg-hoverbg hover:text-primary cursor-pointer transition-colors shrink-0"
                            >
                                <i className="fa fa-arrow-left text-sm" />
                            </button>
                        )}
                        <div className="text-base font-semibold truncate">{headerTitle}</div>
                        {!viewingSettings && selectedFile && selectedFile.path !== "settings.json" && (
                            <span className="text-xs text-muted-foreground font-mono truncate">
                                {selectedFile.path}
                            </span>
                        )}
                    </div>
                    <button
                        ref={closeRef}
                        type="button"
                        onClick={closeModal}
                        aria-label={t("common.close")}
                        className="w-8 h-8 flex items-center justify-center rounded text-secondary hover:bg-hoverbg hover:text-primary cursor-pointer transition-colors shrink-0"
                    >
                        <i className="fa fa-xmark" />
                    </button>
                </div>
                <div className="flex-1 min-h-0">
                    {viewingSettings ? (
                        <SettingsContent
                            model={model}
                            query={query}
                            onQueryChange={setQuery}
                            searchInputRef={searchRef}
                            autoFocusSearch
                        />
                    ) : (
                        <WaveConfigView
                            blockId={SETTINGS_MODAL_BLOCK_ID}
                            blockRef={blockRef}
                            contentRef={contentRef}
                            model={model}
                            hideSidebar
                        />
                    )}
                </div>
            </div>
        </FlexiModal>
    );
};

SettingsModal.displayName = "SettingsModal";

export { SettingsModal };
