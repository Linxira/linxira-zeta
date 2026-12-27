// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext } from "react";
import { AcpPanelChat } from "./useacpchat";

// The active panel id for components rendered inside an AIPanel. Undefined
// keeps the legacy process-wide default panel used by standalone callers/tests.
const AcpPanelContext = createContext<string | undefined>(undefined);

interface AcpPanelProviderProps {
    panelId?: string;
    children: React.ReactNode;
}

export function AcpPanelProvider({ panelId, children }: AcpPanelProviderProps) {
    return <AcpPanelContext.Provider value={panelId}>{children}</AcpPanelContext.Provider>;
}

export function useAcpPanelId(): string | undefined {
    return useContext(AcpPanelContext);
}

export function useAcpPanelChat(): AcpPanelChat {
    const panelId = useContext(AcpPanelContext);
    return AcpPanelChat.getInstance(panelId);
}
