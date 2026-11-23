// 主题的 RN 侧 runtime（SIGLA-520）——`themeState` 的唯一写入方：读/写持久化、订阅 OS appearance、
// 给 UIKit 挂 window override。与发布态分家是为了让 `useThemeColors()` 保持零 RN 依赖。
//
// 为什么用 RN 的 `Appearance` 而不是 NativeWind 的 `colorScheme`：`colorScheme.set()` 本身也只是转调
// `Appearance.setColorScheme()`，多绕一层却把 mobile 里唯一一处 `nativewind` import 带进 store 链
// （`nativewind` 在 vitest/jsdom 下 import 即 SyntaxError）。className 侧的颜色不靠 NativeWind 的
// colorScheme 解析——它走根 View 上的 `vars()`，见 `themeVars.ts` 文件头。
import { Appearance, AppState } from "react-native";

import { kvStore } from "../storage/kvStore";
import {
  resolvePersistedThemePreference,
  type ResolvedTheme,
  type ThemePreference,
} from "./themePreference";
import { applySystemColorScheme, applyThemePreference, markThemeHydrated } from "./themeState";

export const THEME_STORAGE_KEY = "sigla.mobile.theme";

function readSystemColorScheme(): ResolvedTheme | null {
  const scheme = Appearance.getColorScheme();
  return scheme === "light" || scheme === "dark" ? scheme : null;
}

/**
 * 显式档给 UIKit 挂 window `overrideUserInterfaceStyle`，让**原生 chrome**（键盘、滚动条、系统控件、
 * 原生 modal 底衬）也跟着翻；`system` 档必须清掉 override，否则 `Appearance.getColorScheme()` 之后
 * 恒返回 override、读不回真 OS 值（RN Appearance.js：override 直接覆盖缓存）。
 *
 * 「清掉」的写法：RN 0.87 起是 `setColorScheme("auto")`（0.86 的 `"unspecified"` 废弃，更早是 `null`）——
 * 语义不变，RN 拿到它就移除 override、回读真系统值再写回缓存（Appearance.js 的 `colorScheme === 'auto'` 分支）。
 */
function applyNativeAppearance(preference: ThemePreference): void {
  Appearance.setColorScheme(preference === "system" ? "auto" : preference);
}

/** 改主题偏好——presentation state + 原生 chrome + 持久化，三件事一处收口。 */
export function setMobileThemePreference(preference: ThemePreference): void {
  applyNativeAppearance(preference);
  // 清掉 override 之后才读得回真 OS 值；显式档下这一读拿到的是 override 自身，resolveTheme 会忽略。
  applySystemColorScheme(readSystemColorScheme());
  applyThemePreference(preference);
  // 写失败不该影响当前会话（下次冷启退回 system 而已），故只吞掉并记一条 warn。
  void kvStore.setItem(THEME_STORAGE_KEY, preference).catch((error: unknown) => {
    console.warn("[Theme] Failed to persist theme preference", error);
  });
}

/**
 * 冷启动装配：订阅 OS appearance + 读回持久偏好。**必须 await 到 resolve 才放行导航树**——
 * 否则会先以错误主题闪一帧（AC）。读失败/非法值一律降级 `system` 并照常放行。
 */
export async function startMobileThemeRuntime(): Promise<void> {
  // ⚠️ 整个函数体包 try/finally，`markThemeHydrated` 放 finally：bootstrap 门等的就是它，
  // 这里**任何一步**抛错（Appearance/AppState 订阅、setColorScheme、storage）都会让 App 永久停在
  // boot spinner 上——那正好是「读失败也要安全降级并放行」的反面。
  let preference: ThemePreference = "system";
  try {
    Appearance.addChangeListener(({ colorScheme }) => {
      applySystemColorScheme(
        colorScheme === "light" || colorScheme === "dark" ? colorScheme : null,
      );
    });
    // 后台期的 OS 主题变化不保证补发 appearance 事件（RN 只在 UIKit trait 变更时发），
    // 故回前台补读一次——AC「前后台切换」这条靠它。
    AppState.addEventListener("change", (status) => {
      if (status === "active") applySystemColorScheme(readSystemColorScheme());
    });

    let persisted: unknown;
    try {
      persisted = await kvStore.getItem(THEME_STORAGE_KEY);
    } catch (error) {
      console.warn("[Theme] Failed to read persisted theme preference", error);
      persisted = undefined;
    }
    preference = resolvePersistedThemePreference(persisted);
    applyNativeAppearance(preference);
    applySystemColorScheme(readSystemColorScheme());
  } catch (error) {
    console.warn("[Theme] Theme runtime bootstrap degraded to system", error);
    preference = "system";
  } finally {
    markThemeHydrated(preference);
  }
}
