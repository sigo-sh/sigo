import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

import {
  createSourceFile,
  forEachChild,
  isStringLiteralLike,
  ScriptKind,
  ScriptTarget,
  type Node,
} from "typescript";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  COLOR_PREFERENCES,
  resolveFillTones,
  tradeTextTonesTable,
  UP_TONES,
} from "@sigla/trade-settings";

import {
  darkPalette,
  DERIVED_PALETTE_KEYS,
  lightPalette,
  paletteTable,
  SCREEN_SURFACES,
  themePalettes,
  type ThemePalette,
} from "./palette";
import { generatedPalettes, runtimePaletteKeys } from "./palette.generated";
import type { ResolvedTheme } from "./themePreference";
import { paletteKeyOf, THEME_CLASS_TOKENS, themeVarName, toThemeVars } from "./themeVars";

const require = createRequire(import.meta.url);
// tailwind.config.js 是 CommonJS，且是 className 侧唯一消费 token 的地方——直接读它，
// 别抄一份键名清单（抄一份就又多一个真相源，正是本票要消灭的东西）。
const tailwindConfig = require("../../../tailwind.config.js") as {
  theme: { fontSize: Record<string, unknown>; extend: { colors: Record<string, string> } };
};

const HEX = /^#[0-9a-f]{6}$/;
const RGBA = /^rgba\(\d{1,3},\d{1,3},\d{1,3},(0|1|0?\.\d+)\)$/;
const MOBILE_SRC_ROOT = join(dirname(require.resolve("../../../tailwind.config.js")), "src");
const COLOR_UTILITY = /(?:^|[^a-z0-9-])((?:bg|text|border)-([a-z0-9-]+))/g;

const KNOWN_NON_PALETTE_UTILITIES = new Set([
  // Tailwind 内建的固定色/透明色，不属于主题 palette。
  "bg-black",
  "bg-transparent",
  "bg-white",
  "text-black",
  "text-transparent",
  "text-white",
  "border-transparent",
  // 对齐 utility 共用 text- 前缀，但不是颜色。（rem 字号类已按 ADR-0186 清零，不再豁免。）
  "text-left",
  "text-center",
  "text-right",
  // border 方位与宽度 utility 共用 border- 前缀，但不是颜色。
  "border-2",
  "border-b",
  "border-dashed",
  "border-l",
  "border-l-2",
  "border-t",
  "border-y",
  // 字号阶梯档（ADR-0186，`text-caption` …）：同样共用 text- 前缀；名单直接取 tailwind 配置，不另抄一份。
  ...Object.keys(tailwindConfig.theme.fontSize).map((step) => `text-${step}`),
]);

function sourceFilesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFilesIn(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function findUnknownColorUtilities(filePath: string): string[] {
  const source = readFileSync(filePath, "utf8");
  const sourceFile = createSourceFile(
    filePath,
    source,
    ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS,
  );
  // token 清单本身（themeVars.ts 的 THEME_CLASS_TOKENS、本测试的断言）里的裸 token 名如 "text-3"
  // 不是 utility，别被 text- 前缀误认；只豁免这两个文件——业务代码里的 className="text-3" 照样要红
  const isTokenRegistry = /platform\/theme\/(themeVars|palette\.test)\.ts$/.test(filePath);
  let violations: string[] = [];
  const visit = (node: Node) => {
    if (
      isStringLiteralLike(node) &&
      !(isTokenRegistry && (THEME_CLASS_TOKENS as readonly string[]).includes(node.text))
    ) {
      const literal = node.getText(sourceFile);
      for (const match of literal.matchAll(COLOR_UTILITY)) {
        const utility = match[1]!;
        const token = match[2]!;
        if (
          KNOWN_NON_PALETTE_UTILITIES.has(utility) ||
          (THEME_CLASS_TOKENS as readonly string[]).includes(token)
        ) {
          continue;
        }
        const offset = node.getStart(sourceFile) + match.index! + match[0].lastIndexOf(utility);
        const { line } = sourceFile.getLineAndCharacterOfPosition(offset);
        violations = [
          ...violations,
          `${relative(MOBILE_SRC_ROOT, filePath)}:${line + 1} ${utility}`,
        ];
      }
    }
    forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

describe("palette 契约", () => {
  it("light / dark 两档 key 完全对称（不许某档少一个 token）", () => {
    expect(Object.keys(lightPalette).sort()).toEqual(Object.keys(darkPalette).sort());
  });

  it("themePalettes 按 ResolvedTheme 索引到对应档", () => {
    expect(themePalettes.light).toBe(lightPalette);
    expect(themePalettes.dark).toBe(darkPalette);
  });

  it.each([
    ["light", lightPalette],
    ["dark", darkPalette],
  ])("%s 档每个值都是 6 位 hex 或 rgba()（vars 编码依赖此形态）", (_name, palette) => {
    for (const [key, value] of Object.entries(palette)) {
      expect(HEX.test(value) || RGBA.test(value), `${key}=${value}`).toBe(true);
    }
  });

  // 取值来自生成产物（ADR-0184）：多一个 / 少一个键都要在这里红，而不是静默多出一个无人消费的槽
  // 本壳派生的结果色填充两槽（SIGLA-2170）是唯一不出自生成产物的键，显式扣除
  it("生成产物的键集合 + 本壳派生槽逐字等于 ThemePalette", () => {
    type GeneratedKey = Exclude<keyof ThemePalette, (typeof DERIVED_PALETTE_KEYS)[number]>;
    expectTypeOf<keyof (typeof generatedPalettes)["dark"]>().toEqualTypeOf<GeneratedKey>();
    expectTypeOf<keyof (typeof generatedPalettes)["light"]>().toEqualTypeOf<GeneratedKey>();
    const expected = Object.keys(darkPalette)
      .filter((key) => !(DERIVED_PALETTE_KEYS as readonly string[]).includes(key))
      .sort();
    expect(Object.keys(generatedPalettes.light).sort()).toEqual(expected);
    expect(Object.keys(generatedPalettes.dark).sort()).toEqual(expected);
  });

  it("运行期重解析的键 = 交给 trade-settings 的六个涨跌槽", () => {
    expect([...runtimePaletteKeys].sort()).toEqual(
      ["long", "longFill", "longWash", "short", "shortFill", "shortWash"].sort(),
    );
  });

  it("非涨跌槽逐字取自生成产物", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const [key, value] of Object.entries(generatedPalettes[theme])) {
        if ((runtimePaletteKeys as readonly string[]).includes(key)) continue;
        expect(themePalettes[theme][key as keyof ThemePalette], `${theme} ${key}`).toBe(value);
      }
    }
  });
});

// 涨跌六槽（SIGLA-801，ADR-0139 §9）从钉死常量改为 (配色档, 冷暖轴, 明暗主题) 解析——这里只守
// 「运行期解析接线对」的结构；12 组的对比度（含 onFill 对填充）在 trade-settings contrast.test.ts。

describe("涨跌配色 12 组矩阵（3 档 × 2 冷暖 × 2 主题，SIGLA-801 / ADR-0139 §9）", () => {
  const themes: readonly ResolvedTheme[] = ["light", "dark"];

  for (const theme of themes) {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        const label = `${theme}/${preference}/${upTone}`;
        const palette = paletteTable.plain.base[theme][preference][upTone];

        it(`${label}：填充口径逐字等于 resolveFillTones（单一 hex 出处）`, () => {
          const fill = resolveFillTones(preference, upTone);
          expect(palette.longFill).toBe(fill.long.toLowerCase());
          expect(palette.shortFill).toBe(fill.short.toLowerCase());
        });

        // 对比度闸（trade-settings contrast.test.ts）量的是 tradeTextTonesTable 这条路径；
        // 钉住运行期 palette 与它逐字一致，否则闸绿而 mobile 实际渲染的色可以漂走
        it(`${label}：文字口径逐字等于 tradeTextTonesTable（对比度闸量的同一组值）`, () => {
          const text = tradeTextTonesTable()[preference][upTone][theme];
          expect(palette.long).toBe(text.long.toLowerCase());
          expect(palette.short).toBe(text.short.toLowerCase());
        });

        it(`${label}：填充档逐字等于文字档（ADR-0366 后两档同色）`, () => {
          expect(palette.longFill).toBe(palette.long);
          expect(palette.shortFill).toBe(palette.short);
        });
      }
    }
  }
});

// ADR-0139 §10 / SIGLA-804：Yes/No 二元结果非价格方向，恒定不随配色档 × 冷暖轴翻转——
// 与上面「12 组矩阵」覆盖的 long/short（跟随）分槽验证。
describe("预测市场 Yes/No 结果色恒定不跟随配色偏好（ADR-0139 §10，SIGLA-804）", () => {
  const themes: readonly ResolvedTheme[] = ["light", "dark"];

  for (const theme of themes) {
    it(`${theme} 档：outcomeYes/outcomeNo 在全部 3×2 配色组合下逐字相同`, () => {
      const combos = COLOR_PREFERENCES.flatMap((preference) =>
        UP_TONES.map((upTone) => paletteTable.plain.base[theme][preference][upTone]),
      );
      for (const palette of combos) {
        expect(palette.outcomeYes).toBe(themePalettes[theme].outcomeYes);
        expect(palette.outcomeNo).toBe(themePalettes[theme].outcomeNo);
      }
    });
  }

  // SIGLA-2170：填充口径同样恒定，且两主题同值（= 默认档 long/short fill 原值）
  it("outcomeYesFill/outcomeNoFill 在全部主题 × 配色组合 × 屏型下恒等于默认档 fill", () => {
    for (const surface of SCREEN_SURFACES) {
      for (const theme of themes) {
        for (const preference of COLOR_PREFERENCES) {
          for (const upTone of UP_TONES) {
            const palette = paletteTable[surface].base[theme][preference][upTone];
            expect(palette.outcomeYesFill).toBe(darkPalette.longFill);
            expect(palette.outcomeNoFill).toBe(darkPalette.shortFill);
          }
        }
      }
    }
    // 对照组：红涨绿跌（warm）档 long-fill 确实翻了，结果色填充没跟
    const flipped = paletteTable.plain.base.dark.classic.warm;
    expect(flipped.longFill).not.toBe(darkPalette.longFill);
    expect(flipped.outcomeYesFill).toBe(darkPalette.longFill);
  });

  it("翻转冷暖轴（cool→warm）不改变 outcomeYes/outcomeNo，但会改变 long/short（对照组）", () => {
    const cool = paletteTable.plain.base.dark.classic.cool;
    const warm = paletteTable.plain.base.dark.classic.warm;
    expect(warm.outcomeYes).toBe(cool.outcomeYes);
    expect(warm.outcomeNo).toBe(cool.outcomeNo);
    expect(warm.long).not.toBe(cool.long);
    expect(warm.short).not.toBe(cool.short);
  });
});

// chip = 填充轨上的实心键（ADR-0195）：light 白键、dark 亮过填充轨；序关系由 design-tokens ladder.test 钉。
describe("chip 槽", () => {
  it("light 档 chip 是白键，与卡片同色", () => {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        expect(paletteTable.plain.base.light[preference][upTone].chip).toBe("#ffffff");
      }
    }
  });

  it("toThemeVars 编出 --color-chip，className 侧取值与 palette 同源", () => {
    expect(toThemeVars(darkPalette)["--color-chip"]).toBe("42 43 49");
  });
});

// chat 屏型 + float 浮起控件面（ADR-0195 Addendum 2026-10-26）
describe("chat 屏型与 float 槽", () => {
  it("chat 只在 light 改底色，其余槽沿用 plain；dark 与 plain 一致", () => {
    const chat = paletteTable.chat.base;
    const plain = paletteTable.plain.base;
    expect(chat.light.classic.cool).toEqual({ ...plain.light.classic.cool, background: "#f9f9fb" });
    expect(chat.dark.classic.cool).toEqual(plain.dark.classic.cool);
  });

  it("elevated 仍优先于 chat（sheet 子树里 dark 底色抬一档）", () => {
    expect(paletteTable.chat.elevated.dark.classic.cool.background).toBe(
      paletteTable.plain.elevated.dark.classic.cool.background,
    );
  });

  it("float：light 白 / dark 亮于气泡一档，toThemeVars 编出 --color-float", () => {
    expect(lightPalette.float).toBe("#ffffff");
    expect(darkPalette.float).toBe("#1a1a20");
    expect(toThemeVars(darkPalette)["--color-float"]).toBe("26 26 32");
  });
});

describe("className 侧与 imperative 侧同源（单一真相源）", () => {
  it("tailwind.config.js 的 color key 集合逐字等于 THEME_CLASS_TOKENS", () => {
    expect(Object.keys(tailwindConfig.theme.extend.colors).sort()).toEqual(
      [...THEME_CLASS_TOKENS].sort(),
    );
  });

  it("tailwind 每个 color 值都指向对应 CSS 变量，config 里不留任何字面色值", () => {
    for (const [token, value] of Object.entries(tailwindConfig.theme.extend.colors)) {
      const name = themeVarName(token);
      expect(
        value === `var(${name})` || value === `rgb(var(${name}) / <alpha-value>)`,
        `${token}=${value}`,
      ).toBe(true);
    }
  });

  // 两壳同名（ADR-0184 决策 2）：className token 与 palette 键只差 kebab / camelCase 写法
  it("THEME_CLASS_TOKENS 每个 token 的 camelCase 都是真实 palette key", () => {
    for (const token of THEME_CLASS_TOKENS) {
      expect(lightPalette, token).toHaveProperty(paletteKeyOf(token));
    }
  });

  it("paletteKeyOf：kebab → camelCase，数字段也并入", () => {
    expect(paletteKeyOf("muted-foreground")).toBe("mutedForeground");
    expect(paletteKeyOf("long-wash")).toBe("longWash");
    expect(paletteKeyOf("fill-2")).toBe("fill2");
    expect(paletteKeyOf("text-3")).toBe("text3");
  });

  it("tailwind.config.js 源码里不再出现裸 hex（防止有人手抄回去）", () => {
    const source = readFileSync(require.resolve("../../../tailwind.config.js"), "utf8");
    expect(source).not.toMatch(/#[0-9a-fA-F]{6}/);
  });

  // 读 + 解析整棵 src（上千个文件）：单跑约 1.3 s，机器高负载时会超默认 5 s，给显式上限（SIGLA-2321）。
  it("src 里的静态颜色 utility 都引用已发布的主题 token", () => {
    const violations = sourceFilesIn(MOBILE_SRC_ROOT).sort().flatMap(findUnknownColorUtilities);
    expect(
      violations,
      "发现未定义的颜色 utility；请改用 THEME_CLASS_TOKENS 已发布 token，或仅为 Tailwind 非颜色 utility 补白名单",
    ).toEqual([]);
  }, 60_000);
});

describe("toThemeVars", () => {
  it("实心色编成 R G B 通道串（供 rgb(var(--x) / <alpha-value>) 的 alpha 修饰符用）", () => {
    expect(toThemeVars(darkPalette)["--color-background"]).toBe("7 7 12");
    expect(toThemeVars(lightPalette)["--color-background"]).toBe("255 255 255");
    expect(toThemeVars(darkPalette)["--color-primary-foreground"]).toBe("15 15 20");
  });

  it("半透明色原样透传（rgba 不能拆通道，也不吃 alpha 修饰符）", () => {
    expect(toThemeVars(darkPalette)["--color-hair"]).toBe(darkPalette.hair);
    expect(toThemeVars(lightPalette)["--color-long-wash"]).toBe(lightPalette.longWash);
  });

  it("覆盖全部 className token，不多不少", () => {
    expect(Object.keys(toThemeVars(darkPalette)).sort()).toEqual(
      THEME_CLASS_TOKENS.map((token) => themeVarName(token)).sort(),
    );
  });
});
