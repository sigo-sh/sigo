/**
 * 把配色档 + 冷暖涨跌轴解析出的涨跌色写成 `documentElement` 上的 CSS 自定义属性
 * （`--long`/`--long-rgb`/`--long-wash`/`--short`/`--short-rgb`/`--short-wash`）。
 *
 * apps/web 在 **app 根**（AppRoot）调用一次，全 App 一致——交易页内外（Portfolio/Markets/
 * Vault 等）的 `text-long`/`text-short` 均走 CSS `--long/--short` 继承、零 import。
 * 首屏由 __root.tsx / RootDocument.tsx 的内联脚本提前写同一组属性防闪（FOUC）。
 * 明暗主题由壳传入（本包平台中立，不读 web 的 theme store）：dark/light 只改文字口径，
 * 填充口径两档同值——见 `colors.ts`。
 */
import { useEffect } from "react";

import { resolveTradeColorProperties, type ColorTheme } from "../colors";
import {
  useColorPreference,
  useUpTone,
  type ColorPreference,
  type UpTone,
} from "../store/tradeSettingsStore";

/** 把配色档应用到目标元素：写入全部涨跌色自定义属性，同名属性直接覆盖，不残留上一档的值。 */
export function applyTradeColorProperties(
  el: HTMLElement,
  preference: ColorPreference,
  upTone: UpTone,
  theme: ColorTheme,
): void {
  const properties = resolveTradeColorProperties(preference, upTone, theme);
  const entries = Object.entries(properties) as ReadonlyArray<[string, string]>;
  for (const [name, value] of entries) {
    el.style.setProperty(name, value);
  }
}

export function useApplyTradeTheme(theme: ColorTheme): void {
  const colorPreference = useColorPreference();
  const upTone = useUpTone();

  useEffect(() => {
    applyTradeColorProperties(document.documentElement, colorPreference, upTone, theme);
  }, [colorPreference, upTone, theme]);
}
