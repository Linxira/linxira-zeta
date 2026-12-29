// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { FlexiModal } from "@/app/modals/modal";
import { modalsModel } from "@/app/store/modalmodel";
import { WaveConfigView } from "@/app/view/waveconfig/waveconfig";
import { WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { useRef, useState } from "react";
import { t, useI18n } from "../../i18n";
import { AgentsSettings } from "./agentssettings";

interface SettingsModalProps {
    initialFile?: string;
}

const SETTINGS_MODAL_BLOCK_ID = "settings-modal";

const SettingsModal = ({ initialFile }: SettingsModalProps) => {
    useI18n();
    const env = useWaveEnv();
    const modelRef = useRef<WaveConfigViewModel | null>(null);
    const blockRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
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
    const [tab, setTab] = useState<"settings" | "agents">("settings");

    const closeModal = () => modalsModel.popModal();

    return (
        <FlexiModal
            className="w-[1120px] max-w-[96vw] h-[700px] max-h-[90vh] !p-0 overflow-hidden"
            onClickBackdrop={closeModal}
        >
            <div className="flex flex-col w-full h-full min-h-0">
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-border shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="text-base font-semibold">{t("settings.title")}</div>
                        <button
                            type="button"
                            className={`text-sm ${tab === "settings" ? "text-primary font-medium" : "text-secondary"}`}
                            onClick={() => setTab("settings")}
                        >
                            {t("settings.title")}
                        </button>
                        <button
                            type="button"
                            className={`text-sm ${tab === "agents" ? "text-primary font-medium" : "text-secondary"}`}
                            onClick={() => setTab("agents")}
                        >
                            {t("settings.agents.title")}
                        </button>
                    </div>
                    <button
                        type="button"
                        onClick={closeModal}
                        aria-label={t("common.close")}
                        className="w-7 h-7 flex items-center justify-center rounded text-secondary hover:bg-hoverbg hover:text-primary cursor-pointer transition-colors"
                    >
                        <i className="fa fa-xmark" />
                    </button>
                </div>
                <div className="flex-1 min-h-0">
                    {tab === "agents" ? (
                        <AgentsSettings onClose={closeModal} />
                    ) : (
                        <WaveConfigView
                            blockId={SETTINGS_MODAL_BLOCK_ID}
                            blockRef={blockRef}
                            contentRef={contentRef}
                            model={model}
                        />
                    )}
                </div>
            </div>
        </FlexiModal>
    );
};

SettingsModal.displayName = "SettingsModal";

export { SettingsModal };
