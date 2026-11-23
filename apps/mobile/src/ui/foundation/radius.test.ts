import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

import {
  createSourceFile,
  forEachChild,
  isStringLiteralLike,
  isTemplateLiteralToken,
  ScriptKind,
  ScriptTarget,
  type Node,
} from "typescript";
import { describe, expect, it } from "vitest";

import { capsule, capsuleShape, concentric, RAD } from "./radius";

const require = createRequire(import.meta.url);
// 直接读 config 本体，不抄键名清单——抄一份就又多一个真相源（同 palette.test.ts 先例）。
const CONFIG_PATH = require.resolve("../../../tailwind.config.js");
const tailwindConfig = require(CONFIG_PATH) as {
  theme: { borderRadius?: Record<string, string>; extend: { borderRadius?: unknown } };
};
const generatedBorderRadius = require("../../platform/theme/borderRadius.generated.js") as Record<
  string,
  string
>;
const MOBILE_SRC_ROOT = join(dirname(CONFIG_PATH), "src");

describe("圆角三类（ADR-0203 决策 5）", () => {
  it.each([
    [28, 14],
    [34.33, 17.165],
    [44, 22],
    [50.33, 25.165],
  ])("capsule：高 %d ⇒ 圆角 %d", (height, borderRadius) => {
    expect(capsule(height)).toBe(borderRadius);
    expect(capsuleShape(height)).toEqual({ height, borderRadius });
  });

  it("concentric：内 = 外 − 内边距，下限 0", () => {
    expect(concentric(25, 3)).toBe(22);
    expect(concentric(4, 6)).toBe(0);
  });

  it("fixed 档：文本输入外壳 xl = 12、卡片 14", () => {
    expect(RAD.xl).toBe(12);
    expect(RAD.card).toBe(14);
  });
});

describe("tailwind 圆角档是 RAD 的唯一投影", () => {
  it("theme.borderRadius 就是生成产物本身，整体覆写不走 extend", () => {
    expect(tailwindConfig.theme.borderRadius).toBe(generatedBorderRadius);
    expect(tailwindConfig.theme.extend.borderRadius).toBeUndefined();
  });

  it("键集合 = RAD 的键 + none，值逐字一致", () => {
    const expected = Object.fromEntries([
      ["none", "0px"],
      ...Object.entries(RAD).map(([key, value]) => [key, `${value}px`]),
    ]);
    expect(tailwindConfig.theme.borderRadius).toEqual(expected);
  });
});

// ── 结构闸：apps/mobile/src 不许出现绕过 RAD 的圆角 ─────────────────────────────
// 允许的 className 只有 `rounded(-side)?-<RAD 档名 | none>`；其余（任意值 `rounded-[9px]`、
// 已不存在的 `xl` / `2xl` / `3xl`、无档名的裸 `rounded`——覆写后它不再编译出任何圆角）一律报红。
// 另禁 `borderRadius: <数字>` 与 `radius={<数字>}`。唯一逃生口：同行或上一行写
// `// radius-exempt: <理由 + 稿出处>`。注释里提到的类名不扫（只扫字面量）。
const EXEMPT = /\/\/ radius-exempt: \S/;
const ALLOWED_ROUNDED = new RegExp(
  `^rounded(?:-(?:t|b|l|r|tl|tr|bl|br))?-(?:${["none", ...Object.keys(RAD)].join("|")})$`,
);
const ROUNDED_UTILITY = /(?<![\w-])rounded(?:-[^\s"'`}]+)?(?![\w-])/g;
const LITERAL_RULES: readonly (readonly [RegExp, string])[] = [
  [/borderRadius:\s*\d/, "borderRadius 写死数字"],
  [/radius=\{\d/, "radius prop 写死数字"],
];

function sourceFilesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFilesIn(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

// className 只活在字符串 / 模板字面量里——按 AST 只扫字面量，免得把 `const rounded = …` 这类
// 标识符当成裸 `rounded` 类误报；两条字面量规则（`borderRadius:` / `radius={`）是代码形态，按行扫。
function stringLiteralSpans(filePath: string, source: string): { start: number; text: string }[] {
  const sourceFile = createSourceFile(
    filePath,
    source,
    ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS,
  );
  let spans: { start: number; text: string }[] = [];
  const visit = (node: Node) => {
    if (isStringLiteralLike(node) || isTemplateLiteralToken(node)) {
      spans = [...spans, { start: node.getStart(sourceFile), text: node.getText(sourceFile) }];
    }
    forEachChild(node, visit);
  };
  visit(sourceFile);
  return spans.map((span) => ({
    start: sourceFile.getLineAndCharacterOfPosition(span.start).line,
    text: span.text,
  }));
}

function findRadiusViolations(filePath: string, source: string): string[] {
  const lines = source.split("\n");
  const exempt = (index: number) =>
    EXEMPT.test(lines[index] ?? "") || (index > 0 && EXEMPT.test(lines[index - 1]!));
  const utilities = stringLiteralSpans(filePath, source).flatMap(({ start, text }) =>
    text.split("\n").flatMap((segment, offset) =>
      exempt(start + offset)
        ? []
        : [...segment.matchAll(ROUNDED_UTILITY)]
            .map((match) => match[0])
            .filter((utility) => !ALLOWED_ROUNDED.test(utility))
            .map((utility) => `${filePath}:${start + offset + 1} ${utility}`),
    ),
  );
  const literals = lines.flatMap((line, index) =>
    exempt(index)
      ? []
      : LITERAL_RULES.filter(([rule]) => rule.test(line)).map(
          ([, label]) => `${filePath}:${index + 1} ${label}`,
        ),
  );
  return [...utilities, ...literals];
}

describe("圆角结构闸（SIGLA-1415）", () => {
  it.each([
    ['className="rounded-[9px] px-3"', true],
    ['className="rounded-t-[20px]"', true],
    ['className="rounded-3xl bg-card"', true],
    ['className="rounded-2xl"', true],
    ['className="self-start rounded px-1.5"', true],
    ["style={{ borderRadius: 13 }}", true],
    ["<Card radius={22}>", true],
    ["className={`rounded-[9px] ${tone}`}", true],
    ["const rounded = value.decimalPlaces(2);", false],
    ['className="rounded-card bg-card"', false],
    ['className="rounded-t-sheet"', false],
    ['className="rounded-full"', false],
    ["style={{ borderRadius: RAD.sm }}", false],
    ['<Card radius="sheet">', false],
    ["style={{ borderRadius: 4 }} // radius-exempt: 导出位图，稿无分享卡", false],
  ])("%s ⇒ 违规 %s", (line, violates) => {
    expect(findRadiusViolations("x.tsx", line).length > 0).toBe(violates);
  });

  it("上一行的 radius-exempt 注释豁免下一行", () => {
    expect(
      findRadiusViolations("x.tsx", "// radius-exempt: 导出位图\nstyle={{ borderRadius: 4 }}"),
    ).toEqual([]);
  });

  it("apps/mobile/src 全量无违规（radius.ts 是刻度出处本身，除外）", () => {
    const violations = sourceFilesIn(MOBILE_SRC_ROOT)
      .filter((path) => !path.endsWith(join("foundation", "radius.ts")))
      .sort()
      .flatMap((path) =>
        findRadiusViolations(relative(MOBILE_SRC_ROOT, path), readFileSync(path, "utf8")),
      );
    expect(
      violations,
      "圆角只走 RAD：容器用 rounded-<RAD 档名>，固定高度控件用 capsuleShape(h) / capsule(h)；确属例外写 `// radius-exempt: <理由 + 稿出处>`",
    ).toEqual([]);
  });
});
