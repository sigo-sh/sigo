import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { Locale } from "@sigla/i18n-locales";

import { kvStore } from "../storage/kvStore";
import { activateMobileLocale } from "./i18n";
import { resolvePersistedLocale, resolvePreferredLocale } from "./resolveLocale";

const STORAGE_KEY = "sigla.mobile.locale";

interface MobileLocaleState {
  readonly locale: Locale;
  readonly hydrated: boolean;
  readonly setLocale: (locale: Locale) => void;
}

const systemLocale = resolvePreferredLocale(Intl.DateTimeFormat().resolvedOptions().locale);
activateMobileLocale(systemLocale);

export const useMobileLocaleStore = create<MobileLocaleState>()(
  persist(
    (set) => ({
      locale: systemLocale,
      hydrated: false,
      setLocale: (locale) => {
        activateMobileLocale(locale);
        set({ locale });
      },
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => kvStore),
      partialize: ({ locale }) => ({ locale }),
      onRehydrateStorage: () => (state) => {
        // 存储读取失败或返回空状态时仍须放行启动；不能让整棵 App 永久停在 spinner。
        const locale = resolvePersistedLocale(state?.locale, systemLocale);
        activateMobileLocale(locale);
        useMobileLocaleStore.setState({ locale, hydrated: true });
      },
    },
  ),
);
