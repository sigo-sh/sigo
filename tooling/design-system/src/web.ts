// web 产物：theme.css 的 `:root`（light 基准）/ `.dark`（只写与 light 不同的值）取值块 +
// `@theme inline` 桥接 + `@theme` 字号扩展。选择器结构与格式约定照 ADR-0056，不改。
import {
  COLOR_TOKENS,
  ELEVATION,
  WEB_LAYOUT,
  WEB_TYPE_RAMP,
  webRadiusDeclarations,
  webRem,
  Z_INDEX,
  type ColorToken,
} from "@sigla/design-tokens";

import { webMotionBridge, webMotionDeclarations } from "./motion";
import { GENERATED_BANNER, valueFor } from "./resolve";

type Declarations = [name: string, value: string][];

function block(selector: string, declarations: Declarations): string {
  const body = declarations.map(([name, value]) => `  --${name}: ${value};`).join("\n");
  return `${selector} {\n${body}\n}`;
}

const colorEntries = Object.entries(COLOR_TOKENS) as [string, ColorToken][];
const elevationEntries = Object.entries(ELEVATION);

function schemeDeclarations(scheme: "light" | "dark"): Declarations {
  const out: Declarations = [];
  for (const [name, token] of colorEntries) {
    const value = valueFor(token.values, "web", scheme);
    if (value !== undefined) out.push([name, value]);
  }
  for (const [name, values] of elevationEntries) {
    const value = valueFor(values, "web", scheme);
    if (value !== undefined) out.push([`elevation-${name}`, value]);
  }
  return out;
}

function rootDeclarations(): Declarations {
  return [
    ...schemeDeclarations("light"),
    ...Object.entries(Z_INDEX).map(([name, z]): [string, string] => [`z-${name}`, String(z)]),
    // 布局 token（ADR-0223 决策 5）：不随主题变，只在 :root
    ...Object.entries(WEB_LAYOUT).map(([name, px]): [string, string] => [name, `${px}px`]),
    // 动效 token（ADR-0246）：不随主题变，只在 :root
    ...webMotionDeclarations(),
  ];
}

/** `.dark` 只覆写与 `:root` 不同的值：同值的槽（分享卡恒定色、跟随 --foreground 的井边）靠继承。 */
function darkDeclarations(): Declarations {
  const light = new Map(schemeDeclarations("light"));
  return schemeDeclarations("dark").filter(([name, value]) => light.get(name) !== value);
}

function webPresent(token: ColorToken): boolean {
  return (
    valueFor(token.values, "web", "light") !== undefined ||
    valueFor(token.values, "web", "dark") !== undefined
  );
}

function bridgeDeclarations(): Declarations {
  const out: Declarations = [];
  for (const [name, token] of colorEntries) {
    if (token.bridge === false || !webPresent(token)) continue;
    out.push([`color-${name}`, `var(--${name})`]);
  }
  // 圆角四档 + 同心菜单行 + 旧浮层档别名（ADR-0223 决策 4）：字面量 inline 进 utility，rounded-full 走 Tailwind 默认
  for (const { name, value } of webRadiusDeclarations()) out.push([`radius-${name}`, value]);
  // 布局 token 桥成 spacing：p-panel-p / px-page-x / h-page-header-h / min-h-row …
  for (const name of Object.keys(WEB_LAYOUT)) out.push([`spacing-${name}`, `var(--${name})`]);
  for (const [name, values] of elevationEntries) {
    // mobile 专属档（control）web 没有 --elevation-*，不桥
    if (valueFor(values, "web", "light") === undefined) continue;
    out.push([`shadow-${name}`, `var(--elevation-${name})`]);
  }
  // 缓动桥成 Tailwind `ease-*` utility；时长 Tailwind v4 无命名空间，用 `duration-(--duration-base)`
  out.push(...webMotionBridge());
  return out;
}

/**
 * 字号角色梯（ADR-0223 决策 1）：源是 px，产物换算成 rem 跟随浏览器字号设置。
 * Tailwind 默认档不覆写；用法由 web-design-scale 闸（ESLint）禁掉。
 */
function fontDeclarations(): Declarations {
  const steps = [...Object.entries(WEB_TYPE_RAMP)];
  return steps.flatMap(([name, step]): Declarations => [
    [`text-${name}`, webRem(step.size)],
    [`text-${name}--line-height`, webRem(step.lineHeight)],
  ]);
}

export function renderWebTheme(): string {
  return [
    [
      `/* ${GENERATED_BANNER}.`,
      "   源：packages/design-tokens（ADR-0184）；改值改源后重新生成：pnpm tokens:generate",
      "   结构（ADR-0056）：`:root` = light 基准；`.dark` 只覆写与 light 不同的值——分享卡恒定色（ADR-0099）、",
      "   跟随 --foreground 的井边靠继承；`@theme inline` 桥接成 Tailwind utility，var() 在使用点按作用域重解析。",
      "   非 token 的手写 CSS（autofill / keyframes）在同目录 base.css。 */",
    ].join("\n"),
    block(":root", rootDeclarations()),
    block(".dark", darkDeclarations()),
    block("@theme inline", bridgeDeclarations()),
    block("@theme", fontDeclarations()),
  ].join("\n\n");
}
