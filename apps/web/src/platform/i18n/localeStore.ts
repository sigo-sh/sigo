// i18n locale store（ADR-0015 god-store 废除 / #06）。
// 从壳级 GlobalStore 迁出的「语言偏好 + 远程语言包」字段——按领域归 i18n 模块自有归属。
// 写入一律走具名 action（setLang），不再有 setGlobal(Partial) 任意写后门。
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DEFAULT_LOCALE, isSupportedLocale } from "@sigla/i18n-locales";

import { getAppLanguage } from "@/platform/routing/webBridge";

interface LocaleState {
  lang: string; // 当前语言 形如 en-US
}

interface LocaleStore extends LocaleState {
  /** 切换当前语言。 */
  setLang: (lang: string) => void;
}

// 初始语言解析（与原 GlobalStore 同口径）：webBridge → DEFAULT_LOCALE 回退，
// 且必须是受支持 locale（@sigla/i18n-locales），否则回 DEFAULT_LOCALE。
let appLang = await getAppLanguage();
if (typeof appLang !== "string") appLang = "";

const candidateLang = appLang || DEFAULT_LOCALE;
const initialLang = isSupportedLocale(candidateLang) ? candidateLang : DEFAULT_LOCALE;

export const useLocaleStore = create<LocaleStore>()(
  persist(
    (set) => ({
      lang: initialLang,
      setLang: (lang) => set({ lang }),
    }),
    {
      // persist key 沿用 "global" 以保留用户既有语言偏好（旧 GlobalStore 仅 persist lang）。
      name: "global",
      storage: createJSONStorage(() =>
        typeof window !== "undefined" ? localStorage : (undefined as never),
      ),
      partialize: (state) => ({ lang: state.lang }),
    },
  ),
);

// -------------------- selectors --------------------
const selectLang = (state: LocaleStore) => state.lang;
const selectSetLang = (state: LocaleStore) => state.setLang;

export const useLocaleLang = () => useLocaleStore(selectLang);
export const useSetLang = () => useLocaleStore(selectSetLang);
