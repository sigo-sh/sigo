import { describe, expect, it } from "vitest";

import {
  resolveCandleColors,
  resolveTradeColorProperties,
  TRADE_PALETTES,
  tradeTextTonesTable,
  type ColorTheme,
} from "./colors";
import { COLOR_PREFERENCES, UP_TONES } from "./store/tradeSettingsSchema";

const THEMES: readonly ColorTheme[] = ["dark", "light"];

describe("resolveTradeColorProperties —— 3 档 × 2 方向 × 2 主题穷举", () => {
  it("12 组全部解析出合法 hex，且涨跌两色不相等", () => {
    const seen: string[] = [];
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        for (const theme of THEMES) {
          const properties = resolveTradeColorProperties(preference, upTone, theme);
          expect(properties["--long"]).toMatch(/^#[0-9a-f]{6}$/i);
          expect(properties["--short"]).toMatch(/^#[0-9a-f]{6}$/i);
          expect(properties["--long"]).not.toBe(properties["--short"]);
          seen.push(`${preference}/${upTone}/${theme}`);
        }
      }
    }
    expect(seen).toHaveLength(12);
  });

  it("dark 档本体 = 设计稿原值；冷暖轴决定谁是 long", () => {
    for (const preference of COLOR_PREFERENCES) {
      const { cool, warm } = TRADE_PALETTES[preference];
      expect(resolveTradeColorProperties(preference, "cool", "dark")["--long"]).toBe(cool);
      expect(resolveTradeColorProperties(preference, "cool", "dark")["--short"]).toBe(warm);
      expect(resolveTradeColorProperties(preference, "warm", "dark")["--long"]).toBe(warm);
      expect(resolveTradeColorProperties(preference, "warm", "dark")["--short"]).toBe(cool);
    }
  });

  it("light 档本体 = dark 原值（ADR-0366：不再压暗）", () => {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        const dark = resolveTradeColorProperties(preference, upTone, "dark");
        const light = resolveTradeColorProperties(preference, upTone, "light");
        expect(light["--long"]).toBe(dark["--long"]);
        expect(light["--short"]).toBe(dark["--short"]);
        expect(light["--long-rgb"]).toBe(dark["--long-rgb"]);
        expect(light["--short-rgb"]).toBe(dark["--short-rgb"]);
      }
    }
  });

  it("填充口径（RGB 分量 / 渐变起始色）不随主题变，恒取设计稿原值", () => {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        const dark = resolveTradeColorProperties(preference, upTone, "dark");
        const light = resolveTradeColorProperties(preference, upTone, "light");
        expect(light["--long-rgb"]).toBe(dark["--long-rgb"]);
        expect(light["--short-rgb"]).toBe(dark["--short-rgb"]);
        expect(light["--long-wash"]).toBe(dark["--long-wash"]);
        expect(light["--short-wash"]).toBe(dark["--short-wash"]);
      }
    }
  });

  it("默认档（classic + cool）给出本体 / RGB 分量 / 渐变起始色三件套", () => {
    expect(resolveTradeColorProperties("classic", "cool", "dark")).toEqual({
      "--long": "#2ebd85",
      "--long-rgb": "46, 189, 133",
      "--long-wash": "rgba(46, 189, 133, 0.2)",
      "--short": "#f6465d",
      "--short-rgb": "246, 70, 93",
      "--short-wash": "rgba(246, 70, 93, 0.2)",
    });
  });
});

describe("resolveCandleColors", () => {
  it("蜡烛色与页面涨跌色同源：3 档 × 2 方向全部等于对应的填充口径", () => {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        const { up, down } = resolveCandleColors(preference, upTone);
        const properties = resolveTradeColorProperties(preference, upTone, "dark");
        expect(up).toBe(properties["--long"]);
        expect(down).toBe(properties["--short"]);
        expect(properties["--long-rgb"]).toBe(
          `${parseInt(up.slice(1, 3), 16)}, ${parseInt(up.slice(3, 5), 16)}, ${parseInt(up.slice(5, 7), 16)}`,
        );
      }
    }
  });

  it("翻方向即互换涨跌色（蓝橙档不做特例）", () => {
    for (const preference of COLOR_PREFERENCES) {
      const cool = resolveCandleColors(preference, "cool");
      const warm = resolveCandleColors(preference, "warm");
      expect(warm).toEqual({ up: cool.down, down: cool.up });
    }
  });
});

describe("tradeTextTonesTable()", () => {
  it("与 resolveTradeColorProperties 的本体值逐组一致（首屏防闪镜像的比对基准）", () => {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        for (const theme of THEMES) {
          const properties = resolveTradeColorProperties(preference, upTone, theme);
          expect(tradeTextTonesTable()[preference][upTone][theme]).toEqual({
            long: properties["--long"],
            short: properties["--short"],
          });
        }
      }
    }
  });
});
