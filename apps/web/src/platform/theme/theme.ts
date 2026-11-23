import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";

export type Theme = "dark" | "light";
/** 用户选择：System 跟随系统明暗；`theme` 恒为解析后的实际明暗。 */
export type ThemePreference = Theme | "system";

interface ThemeState {
  theme: Theme;
  preference: ThemePreference;
  /** 显式选明 / 暗（同时把 preference 钉成该值）。 */
  setTheme: (theme: Theme) => void;
  setPreference: (preference: ThemePreference) => void;
}

const systemTheme = (): Theme =>
  typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";

/**
 * 切主题瞬间抑制全局 CSS transition（SIGLA-1292）：`button.tsx`/`tabs.tsx`/`toggle.tsx`
 * 等带 `transition-all|colors` 的组件会在切主题那一帧把颜色从旧主题插值过去，主线程
 * 重算整树样式较重时过渡起跳被拖后 1~3s，表现为「卡在旧主题」。next-themes
 * `disableTransitionOnChange` 同款手法：注入 `transition:none!important` → 改
 * class/data-theme → 强制一次 style flush 让新值当帧生效 → 下一帧移除注入节点，
 * hover 等常规过渡不受影响。
 */
const applyThemeToDOM = (theme: Theme) => {
  const disableTransitions = document.createElement("style");
  disableTransitions.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(disableTransitions);

  document.documentElement.dataset["theme"] = theme;
  document.documentElement.classList.toggle("dark", theme === "dark");

  // 强制同步重算一次样式，让上面注入的 transition:none 在这一帧内就生效。
  void getComputedStyle(document.body).transition;

  requestAnimationFrame(() => {
    disableTransitions.remove();
  });
};

/**
 * 首次访问（localStorage 无 persist 值）的默认主题：固定 dark（不跟随系统）。
 * 用户一旦点过开关，persist 会写入并锁定其选择，不再走这里。
 * 判定逻辑须与 __root.tsx 的 FOUC 内联脚本保持一致（运行时与内联脚本无法共享）。
 */
const DEFAULT_THEME: Theme = "dark";

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: DEFAULT_THEME,
      preference: DEFAULT_THEME,
      setTheme: (theme: Theme) => {
        applyThemeToDOM(theme);
        set({ theme, preference: theme });
      },
      setPreference: (preference: ThemePreference) => {
        const theme = preference === "system" ? systemTheme() : preference;
        applyThemeToDOM(theme);
        set({ theme, preference });
      },
    }),
    {
      name: "sigla-theme",
      // 🔴 服务端必须整个**不给** storage，不能给一个「返回 undefined 的 getStorage」：
      // `createJSONStorage` 只在 getter **抛错**时才返回 undefined，getter 返回 undefined 时它照样
      // 包一层 → persist 在建 store 时调 `storage.getItem` → `undefined.getItem` 直接 TypeError。
      // landing 走 SSG 真渲染（ADR-0098），本模块自此会在构建期被求值，这条不是理论问题。
      storage: typeof window === "undefined" ? undefined : createJSONStorage(() => localStorage),
      partialize: (state) => ({ theme: state.theme, preference: state.preference }),
    },
  ),
);

export const useThemeSelector = <T>(selector: (state: ThemeState) => T) =>
  useThemeStore(useShallow(selector));

/**
 * 把当前主题写回 `documentElement`。
 *
 * 🔴 **必须有人调，不是锦上添花**：`routes/__root.tsx` 的 THEME_BOOTSTRAP 在 paint 前打的
 * `data-theme` + `.dark` 会被 React 水合**抹掉**（服务端 HTML 上没有这两个属性），实测水合完
 * `documentElement.className` 变回空串。壳侧一直由 `AppRoot` 负责重打，所以从没暴露；
 * landing 走在 `AppRoot` 之外（ADR-0098），漏掉这一步整页会退回浅色。
 */
export function useApplyTheme() {
  const theme = useThemeStore((state) => state.theme);
  const preference = useThemeStore((state) => state.preference);
  useEffect(() => {
    applyThemeToDOM(theme);
  }, [theme]);
  // System 档：订阅系统明暗变化，实时跟随（同步外部系统，故用 effect）。
  useEffect(() => {
    if (preference !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const sync = () => useThemeStore.getState().setPreference("system");
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [preference]);
}
