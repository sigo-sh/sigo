// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { applyTradeColorProperties } from "./useApplyTradeTheme";

describe("applyTradeColorProperties", () => {
  let el: HTMLElement;

  beforeEach(() => {
    el = document.createElement("div");
  });

  it("写入当前配色档对应的 CSS 自定义属性", () => {
    applyTradeColorProperties(el, "colorblind", "cool", "dark");
    expect(el.style.getPropertyValue("--long")).toBe("#3B9EFF");
    expect(el.style.getPropertyValue("--long-rgb")).toBe("59, 158, 255");
    expect(el.style.getPropertyValue("--long-wash")).toBe("rgba(59, 158, 255, 0.2)");
    expect(el.style.getPropertyValue("--short")).toBe("#FFA53B");
    expect(el.style.getPropertyValue("--short-rgb")).toBe("255, 165, 59");
    expect(el.style.getPropertyValue("--short-wash")).toBe("rgba(255, 165, 59, 0.2)");
  });

  it("暖色涨：--long/--short 互换", () => {
    applyTradeColorProperties(el, "classic", "warm", "dark");
    expect(el.style.getPropertyValue("--long")).toBe("#f6465d");
    expect(el.style.getPropertyValue("--short")).toBe("#2ebd85");
  });

  it("light 主题：本体也取填充原值（ADR-0366）", () => {
    applyTradeColorProperties(el, "classic", "cool", "light");
    expect(el.style.getPropertyValue("--long")).toBe("#2ebd85");
    expect(el.style.getPropertyValue("--short")).toBe("#f6465d");
    expect(el.style.getPropertyValue("--long-rgb")).toBe("46, 189, 133");
  });

  it("切换档位时属性被覆盖，不残留上一档的值", () => {
    applyTradeColorProperties(el, "classic", "cool", "dark");
    applyTradeColorProperties(el, "brand", "warm", "dark");
    expect(el.style.getPropertyValue("--long")).toBe("#F75B6D");
    expect(el.style.getPropertyValue("--short")).toBe("#32D3D6");
  });

  it("不动非涨跌色的属性/class（如 dark / 业务 class）", () => {
    el.classList.add("dark", "some-layout");
    applyTradeColorProperties(el, "classic", "cool", "dark");
    expect(el.classList.contains("dark")).toBe(true);
    expect(el.classList.contains("some-layout")).toBe(true);
  });
});
