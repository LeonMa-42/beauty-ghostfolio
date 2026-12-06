import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { controllersApi, syncApi } from "@/lib/api";
import { type ColorHabit, getSemanticPalette, type SemanticPalette } from "@/lib/echartsTheme";
import type { ControllerItem, SyncStatus } from "@/types/api";

interface AppPreferencesContextValue {
  controllerId: string;
  setControllerId: (id: string) => void;
  controllers: ControllerItem[];
  reloadControllers: () => Promise<void>;

  privacyMode: boolean;
  togglePrivacyMode: () => void;

  colorHabit: ColorHabit;
  toggleColorHabit: () => void;
  semanticColors: SemanticPalette;

  isSyncing: boolean;
  syncStatus: SyncStatus | null;
  syncError: string | null;
  dataVersion: number;
  bumpDataVersion: () => void;
  triggerManualSync: () => Promise<void>;
}

const AppPreferencesContext = createContext<AppPreferencesContextValue | null>(null);

const STORAGE_KEYS = {
  controllerId: "bg_perspective_controller",
  privacyMode: "bg_privacy_mode",
  colorHabit: "bg_color_habit",
};

export function AppPreferencesProvider({ children }: { children: React.ReactNode }) {
  const [controllerId, setControllerIdState] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.controllerId) || "all";
  });
  const [controllers, setControllers] = useState<ControllerItem[]>([]);
  const [privacyMode, setPrivacyMode] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEYS.privacyMode) === "true";
  });
  const [colorHabit, setColorHabit] = useState<ColorHabit>(() => {
    return localStorage.getItem(STORAGE_KEYS.colorHabit) === "intl" ? "intl" : "cn";
  });

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const setControllerId = useCallback((id: string) => {
    setControllerIdState(id);
    localStorage.setItem(STORAGE_KEYS.controllerId, id);
  }, []);

  const togglePrivacyMode = useCallback(() => {
    setPrivacyMode((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEYS.privacyMode, String(next));
      return next;
    });
  }, []);

  const toggleColorHabit = useCallback(() => {
    setColorHabit((prev) => {
      const next: ColorHabit = prev === "cn" ? "intl" : "cn";
      localStorage.setItem(STORAGE_KEYS.colorHabit, next);
      return next;
    });
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const reloadControllers = useCallback(async () => {
    try {
      const [ctrlList, status] = await Promise.all([
        controllersApi.list(),
        syncApi.getStatus(),
      ]);
      setControllers(ctrlList);
      setSyncStatus(status);
      if (
        controllerId !== "all" &&
        !ctrlList.some((c) => String(c.id) === controllerId)
      ) {
        setControllerId("all");
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "连接后端失败");
    }
  }, [controllerId, setControllerId]);

  const triggerManualSync = useCallback(async () => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      await syncApi.triggerGhostfolioSync();
      const [ctrlList, status] = await Promise.all([
        controllersApi.list(),
        syncApi.getStatus(),
      ]);
      setControllers(ctrlList);
      setSyncStatus(status);
      setDataVersion((v) => v + 1);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "同步失败");
      throw err;
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    reloadControllers();
  }, [reloadControllers]);

  const semanticColors = getSemanticPalette(colorHabit);

  return (
    <AppPreferencesContext.Provider
      value={{
        controllerId,
        setControllerId,
        controllers,
        reloadControllers,
        privacyMode,
        togglePrivacyMode,
        colorHabit,
        toggleColorHabit,
        semanticColors,
        isSyncing,
        syncStatus,
        syncError,
        dataVersion,
        bumpDataVersion,
        triggerManualSync,
      }}
    >
      {children}
    </AppPreferencesContext.Provider>
  );
}

export function useAppPreferences(): AppPreferencesContextValue {
  const ctx = useContext(AppPreferencesContext);
  if (!ctx) {
    throw new Error("useAppPreferences must be used within AppPreferencesProvider");
  }
  return ctx;
}
