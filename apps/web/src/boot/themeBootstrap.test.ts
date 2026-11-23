// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import {
  LEGACY_COLOR_PREFERENCE_MIGRATION,
  TRADE_PALETTES,
  tradeTextTonesTable,
} from "@sigla/trade-settings";

import {
  LEGACY_COLOR_PREFERENCE_MIGRATION_MIRROR,
  THEME_BOOTSTRAP,
  TRADE_PALETTES_MIRROR,
  TRADE_TEXT_TONES_MIRROR,
} from "./themeBootstrap";

describe("首屏防闪脚本的手抄镜像表", () => {
  it("三张表与 @sigla/trade-settings 的权威表逐条一致（改配色档禁止漏改镜像）", () => {
    expect(TRADE_PALETTES_MIRROR).toEqual(TRADE_PALETTES);
    expect(TRADE_TEXT_TONES_MIRROR).toEqual(tradeTextTonesTable());
    expect(LEGACY_COLOR_PREFERENCE_MIGRATION_MIRROR).toEqual(LEGACY_COLOR_PREFERENCE_MIGRATION);
  });
});

function runBootstrap(
  tradeSettings: Record<string, unknown> | null,
  theme: string,
): CSSStyleDeclaration {
  localStorage.clear();
  localStorage.setItem("sigla-theme", JSON.stringify({ state: { theme } }));
  if (tradeSettings) {
    localStorage.setItem("sigla-trade-settings", JSON.stringify({ state: tradeSettings }));
  }
  document.documentElement.removeAttribute("style");
  // 脚本原样进 <script>，这里以同样的同步求值方式跑，断言它真能把属性打到 documentElement。
  new Function(THEME_BOOTSTRAP)();
  return document.documentElement.style;
}

describe("THEME_BOOTSTRAP", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("无偏好时按默认档（classic + cool）写满六个属性", () => {
    const style = runBootstrap(null, "dark");
    expect(style.getPropertyValue("--long")).toBe("#2ebd85");
    expect(style.getPropertyValue("--short")).toBe("#f6465d");
    expect(style.getPropertyValue("--long-rgb")).toBe("46, 189, 133");
    expect(style.getPropertyValue("--short-rgb")).toBe("246, 70, 93");
    expect(style.getPropertyValue("--long-wash")).toBe("rgba(46, 189, 133, 0.2)");
    expect(style.getPropertyValue("--short-wash")).toBe("rgba(246, 70, 93, 0.2)");
  });

  it("light 主题文字口径也取填充原值（ADR-0366）", () => {
    const style = runBootstrap({ colorPreference: "colorblind", upTone: "cool" }, "light");
    expect(style.getPropertyValue("--long")).toBe("#3B9EFF");
    expect(style.getPropertyValue("--short")).toBe("#FFA53B");
    expect(style.getPropertyValue("--long-rgb")).toBe("59, 158, 255");
  });

  it("存量旧值在首屏即按迁移表解析（升级后首帧不闪旧色）", () => {
    const style = runBootstrap({ colorPreference: "caring-model", redGreenReverse: true }, "dark");
    expect(style.getPropertyValue("--long")).toBe("#FFA53B");
    expect(style.getPropertyValue("--short")).toBe("#3B9EFF");
  });

  it("未知旧值落默认档", () => {
    const style = runBootstrap({ colorPreference: "neon" }, "dark");
    expect(style.getPropertyValue("--long")).toBe("#2ebd85");
  });

  it("原型键（localStorage 是用户可写面）不骗过兜底，脚本照常写出默认档", () => {
    const style = runBootstrap({ colorPreference: "constructor", upTone: "toString" }, "dark");
    expect(style.getPropertyValue("--long")).toBe("#2ebd85");
    expect(style.getPropertyValue("--short")).toBe("#f6465d");
  });
});
