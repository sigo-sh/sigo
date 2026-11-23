// 设计系统 artifact 的 token 产物（ADR-0184 决策 6）：`project/tokens.json`（DS artifact 的 list 形态）+
// 校验过 token 引用的 `project/README.md`。取值与用途全部来自 `@sigla/design-tokens`，artifact 不再手改。
//
// tokens.json 形态见 artifact 的 `artifact-type/reference/format.md`：除 type 外每族都是 `{tokens:[{name,value,usage}]}`；
// color 值只认 hex / rgb() / oklch() 等无嵌套函数的字面量或 `{别名}`——`var(--x)` 落成别名，`color-mix()` 在本地解成 hex。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COLOR_TOKENS,
  CONTROL_HEIGHTS,
  CONTROL_HEIGHTS_USAGE,
  ELEVATION,
  ELEVATION_USAGE,
  IOS_METRICS,
  IOS_METRICS_USAGE,
  MOBILE_TYPE_RAMP,
  MODES,
  parseColor,
  RADIUS,
  RADIUS_USAGE,
  SPACING_UNIT_PX,
  SPACING_USAGE,
  WEB_LAYOUT,
  WEB_LAYOUT_USAGE,
  WEB_RADIUS,
  WEB_RADIUS_USAGE,
  WEB_TYPE_RAMP,
  webRadiusDeclarations,
  webRem,
  Z_INDEX,
  Z_INDEX_USAGE,
  type ColorToken,
  type ContrastWaiver,
  type Mode,
  type ModeValues,
  type Platform,
  type Rgba,
  type Scheme,
} from "@sigla/design-tokens";

import { GENERATED_BANNER, valueFor } from "./resolve";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** 人写的 README 源（使用规则）；生成器只校验其中的 token 引用并追加生成段。 */
export const README_SOURCE = path.join(HERE, "../artifact/README.md");

const THEME_NAMES: Readonly<Record<Mode, string>> = {
  "web-dark": "Web Dark (default)",
  "web-light": "Web Light",
  "mobile-dark": "Mobile Dark",
  "mobile-light": "Mobile Light",
};

/** artifact 主题开关 `<html data-theme>` 里属于 dark 档的 id（bundle.css 的 `dark:` 变体认它们）。 */
export const DARK_THEME_IDS = MODES.filter((mode) => mode.endsWith("-dark"));

function splitMode(mode: Mode): [Platform, Scheme] {
  const [platform, scheme] = mode.split("-") as [Platform, Scheme];
  return [platform, scheme];
}

function modeLiteral(values: ModeValues, mode: Mode): string | undefined {
  const [platform, scheme] = splitMode(mode);
  return valueFor(values, platform, scheme);
}

const colorEntries = Object.entries(COLOR_TOKENS) as [string, ColorToken][];
const colorByName = new Map(colorEntries);

const hexByte = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, "0");

function toHex({ r, g, b, alpha }: Rgba): string {
  const rgb = `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`;
  return alpha >= 1 ? rgb : `${rgb}${hexByte(alpha)}`;
}

const REF = /^var\(--([a-z0-9-]+)\)$/;

/** 单个 mode 的 artifact 色值：纯引用 → `{别名}`；含 color-mix / 嵌套 var → 同 mode 解析成 hex；其余原样。 */
function artifactColor(name: string, mode: Mode, literal: string): string {
  const alias = REF.exec(literal)?.[1];
  if (alias !== undefined) {
    const target = colorByName.get(alias);
    if (!target || modeLiteral(target.values, mode) === undefined) {
      throw new Error(`${name} 在 ${mode} 引用了该档没有值的 ${alias}`);
    }
    return `{${alias}}`;
  }
  if (!/color-mix\(|var\(/.test(literal)) return literal;
  return toHex(
    parseColor(literal, (ref) => {
      const target = colorByName.get(ref);
      const value = target && modeLiteral(target.values, mode);
      if (value === undefined) throw new Error(`${name} 在 ${mode} 引用了该档没有值的 ${ref}`);
      return value;
    }),
  );
}

function perMode(values: ModeValues, convert: (mode: Mode, literal: string) => string): PerTheme {
  const out: PerTheme = {};
  for (const mode of MODES) {
    const literal = modeLiteral(values, mode);
    if (literal !== undefined) out[mode] = convert(mode, literal);
  }
  return out;
}

/** 某档没有值时页面回落到第一个主题（web-dark）：写进 usage，别让读者把占位当成该壳取值。 */
function absenceNote(values: ModeValues): string | undefined {
  const missing = MODES.filter((mode) => modeLiteral(values, mode) === undefined);
  if (missing.length === 0) return undefined;
  if (missing.every((mode) => mode.startsWith("mobile-")) && missing.length === 2) {
    return `Web only: mobile themes show the ${MODES[0]} value as a placeholder.`;
  }
  return `No value in ${missing.join(", ")}: shows the ${MODES[0]} value as a placeholder.`;
}

function waiverNote(waiver: ContrastWaiver): string {
  const scope = waiver.modes ? ` (${waiver.modes.join(", ")})` : "";
  return `⚠️ Contrast waiver${scope}: ${waiver.reason}; floor ${waiver.min}:1.`;
}

function colorUsage(token: ColorToken): string {
  return [
    token.usage,
    token.runtime
      ? "Fallback only: @sigla/trade-settings re-resolves it at runtime from the user's color preference; shown is the classic + cool default."
      : undefined,
    absenceNote(token.values),
    ...(token.contrast ?? []).flatMap((req) =>
      req.contrastWaiver ? [waiverNote(req.contrastWaiver)] : [],
    ),
  ]
    .filter((part) => part !== undefined)
    .join(" ");
}

/** 字体文件与 family 栈是 artifact 的展示配置（web 壳源：apps/web/src/style/global.font-family.css / global.css）。 */
const TYPE_FONTS = [
  {
    family: "Inter Variable",
    file: "fonts/inter-latin-wght-normal.woff2",
    weight: "100 900",
    style: "normal",
  },
];
const TYPE_FAMILIES = {
  sans: '"Inter Variable", ui-sans-serif, system-ui, sans-serif',
  mono: '"Inter Variable", ui-sans-serif, system-ui, sans-serif',
  code: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  "sigla-sans": '"Sigla Sans", "IBMPlexSans", -apple-system, system-ui, Roboto, Arial, sans-serif',
  playfair: '"Playfair Display", "Times New Roman", "Source Han Serif SC", "Songti SC", serif',
};

type PerTheme = Partial<Record<Mode, string>>;

interface ListToken<Value = string> {
  name: string;
  value: Value;
  usage: string;
}

function typeFamily() {
  // 大号在前：Typography 页自上而下由大到小
  // web 与 web 壳产物同口径：源 px，换算 rem
  const styles = Object.entries(WEB_TYPE_RAMP)
    .reverse()
    .map(([step, font]) => ({
      name: `type-${step}`,
      fontSize: webRem(font.size),
      lineHeight: webRem(font.lineHeight),
      usage: `Web \`text-${step}\` (${font.size}/${font.lineHeight}px). ${font.usage}`,
    }));
  const mobileStyles = Object.entries(MOBILE_TYPE_RAMP)
    .reverse()
    .map(([step, font]) => ({
      name: `type-mobile-${step}`,
      fontSize: `${font.size}px`,
      lineHeight: `${font.lineHeight}px`,
      usage: `Mobile \`text-${step}\`. ${font.usage}`,
    }));
  return {
    fonts: TYPE_FONTS,
    families: TYPE_FAMILIES,
    groups: [
      { name: "Scale", family: "sans", styles },
      { name: "Mobile scale", family: "sans", styles: mobileStyles },
    ],
  };
}

function colorTokens(): ListToken<PerTheme>[] {
  return colorEntries.map(([name, token]) => ({
    name,
    value: perMode(token.values, (mode, literal) => artifactColor(name, mode, literal)),
    usage: colorUsage(token),
  }));
}

function spacingTokens(): ListToken[] {
  // 对象的整数键会被排到前面（"0.5" 落到 "8" 之后），按数值重排
  const steps = Object.entries(SPACING_USAGE).sort(([a], [b]) => Number(a) - Number(b));
  return [
    ...steps.map(([step, usage]) => ({
      name: `space-${step}`,
      value: `${Number(step) * SPACING_UNIT_PX}px`,
      usage: `Tailwind \`p-${step}\` / \`gap-${step}\` (${SPACING_UNIT_PX}px grid). ${usage}`,
    })),
    // 布局 token（ADR-0223 决策 5）：名字即 web 的 CSS 变量名
    ...(Object.keys(WEB_LAYOUT) as (keyof typeof WEB_LAYOUT)[]).map((name) => ({
      name,
      value: `${WEB_LAYOUT[name]}px`,
      usage: `Web layout \`--${name}\` (Tailwind \`*-${name}\` spacing). ${WEB_LAYOUT_USAGE[name]}`,
    })),
  ];
}

function radiusTokens(): ListToken[] {
  return [
    // web 圆角四档 + 同心菜单行 + 旧浮层档别名（ADR-0223 决策 4），与 web 壳产物同一份声明
    ...webRadiusDeclarations().map(({ name, value, usage }) => ({
      name: `radius-${name}`,
      value,
      usage: `Web \`rounded-${name}\`. ${usage}`,
    })),
    {
      name: "radius-full",
      value: `${WEB_RADIUS.full}px`,
      usage: `Web \`rounded-full\` (Tailwind default). ${WEB_RADIUS_USAGE.full}`,
    },
    ...Object.entries(RADIUS).map(([name, value]) => ({
      name: `rad-${name}`,
      value: `${value}px`,
      usage: `Mobile \`RAD.${name}\`. ${RADIUS_USAGE[name as keyof typeof RADIUS]}`,
    })),
  ];
}

function sizeTokens(): ListToken[] {
  const ios = (Object.keys(IOS_METRICS) as (keyof typeof IOS_METRICS)[]).map((name) => ({
    name: `ios-${name}`,
    value: `${IOS_METRICS[name]}px`,
    usage: `iOS 27 measured. ${IOS_METRICS_USAGE[name]}`,
  }));
  const controls = (Object.keys(CONTROL_HEIGHTS) as (keyof typeof CONTROL_HEIGHTS)[]).flatMap(
    (platform) =>
      Object.entries(CONTROL_HEIGHTS[platform]).map(([name, height]) => ({
        name: `control-${platform}-${name}`,
        value: `${height}px`,
        usage: (CONTROL_HEIGHTS_USAGE[platform] as Readonly<Record<string, string>>)[name]!,
      })),
  );
  return [...ios, ...controls];
}

function shadowTokens(): ListToken<PerTheme>[] {
  return (Object.keys(ELEVATION) as (keyof typeof ELEVATION)[]).map((name) => ({
    name: `elevation-${name}`,
    value: perMode(ELEVATION[name], (_, literal) => literal),
    usage: [`Tailwind \`shadow-${name}\`. ${ELEVATION_USAGE[name]}`, absenceNote(ELEVATION[name])]
      .filter((part) => part !== undefined)
      .join(" "),
  }));
}

function zIndexTokens(): ListToken[] {
  return (Object.keys(Z_INDEX) as (keyof typeof Z_INDEX)[]).map((name) => ({
    name: `z-${name}`,
    value: String(Z_INDEX[name]),
    usage: Z_INDEX_USAGE[name],
  }));
}

/** 除 type 外各族共享同一个 `--name` 命名空间（format.md：重名会被页面丢弃）。 */
export function artifactTokens() {
  return {
    name: "Sigla",
    version: 1,
    meta: {
      generated: GENERATED_BANNER,
      source: "github",
      repo: "berthlab/berth",
      package: "packages/design-tokens",
      generator: "tooling/design-system",
      adr: "docs/adr/0184-design-tokens-single-source-generated-per-shell.md",
    },
    color: {
      themes: MODES.map((id) => ({ id, name: THEME_NAMES[id] })),
      tokens: colorTokens(),
    },
    type: typeFamily(),
    spacing: { tokens: spacingTokens() },
    radius: { tokens: radiusTokens() },
    size: { tokens: sizeTokens() },
    shadow: { tokens: shadowTokens() },
    zIndex: { tokens: zIndexTokens() },
  };
}

export function renderArtifactTokens(): string {
  return `${JSON.stringify(artifactTokens(), null, 2)}\n`;
}

/**
 * mobile 面作用域块（ADR-0195 决策 3 / 4 + Addendum 2026-10-26）：屏根声明 `data-surface="grouped"` / `"chat"`、
 * sheet 根声明 `data-level="elevated"`，
 * 只覆写声明了作用域值的槽。elevated 块排在后面：同一节点两者都声明时它赢（与 App 的优先级一致）。
 * 同节点（`[data-theme][data-surface]`）与后代（`[data-theme] [data-surface]`）两种写法都给，屏根常把两个属性挂在一起。
 */
function scopeBlocks(): string[] {
  const scopes = [
    ["data-surface", "grouped", "grouped"],
    ["data-surface", "chat", "chat"],
    ["data-level", "elevated", "elevated"],
  ] as const;
  return scopes.flatMap(([attr, value, key]) =>
    (["mobile-dark", "mobile-light"] as const).flatMap((mode) => {
      const declarations = colorEntries.flatMap(([name, token]) => {
        const literal = token[key]?.[mode];
        return literal === undefined ? [] : [`  ${cssVar(name)}: ${literal};`];
      });
      if (declarations.length === 0) return [];
      const selector = `[data-theme="${mode}"][${attr}="${value}"], [data-theme="${mode}"] [${attr}="${value}"]`;
      return [[`${selector} {`, ...declarations, "}"].join("\n")];
    }),
  );
}

/** CSS 自定义属性名：format.md 规定 `.` 要转义（`--space-0\.5`）。 */
const cssVar = (name: string) => `--${name.replace(/\./g, "\\.")}`;
const cssValue = (value: string) => value.replace(/^\{([a-z0-9-]+)\}$/, "var(--$1)");

/**
 * `project/tokens.css`：按 DS 页面编译 tokens.json 的同一规则产出（format.md「tokens.css as compiled」）。
 * 页面只在浏览器里编译、不发布这个文件，Design canvas 的拷贝没有它 bundle.css 就取不到值（ADR-0190 决策 6），故由生成器发布。
 * 每个主题块写全量（缺值回落第一个主题）：别名在声明处求值，只写差异会让嵌套 data-theme 下的别名停在外层主题的值上。
 */
export function renderArtifactTokensCss(): string {
  const tokens = artifactTokens();
  const [first, ...rest] = tokens.color.themes.map((theme) => theme.id);
  const themed = [...tokens.color.tokens, ...tokens.shadow.tokens];
  const themeBlock = (selector: string, mode: Mode) =>
    [
      `${selector} {`,
      ...themed.flatMap((token) => {
        const value = token.value[mode] ?? token.value[first!];
        return value === undefined ? [] : [`  ${cssVar(token.name)}: ${cssValue(value)};`];
      }),
      "}",
    ].join("\n");
  const flat = [tokens.spacing, tokens.radius, tokens.size, tokens.zIndex].flatMap(
    (family) => family.tokens,
  );
  const families = Object.entries(tokens.type.families);
  const styles = tokens.type.groups.flatMap((group) =>
    group.styles.map((style) =>
      [
        `.${style.name} {`,
        `  font-family: var(--font-${group.family});`,
        `  font-size: ${style.fontSize};`,
        `  line-height: ${style.lineHeight};`,
        "}",
      ].join("\n"),
    ),
  );
  const fonts = tokens.type.fonts.map((font) =>
    [
      "@font-face {",
      `  font-family: "${font.family}";`,
      `  src: url("${font.file}") format("woff2");`,
      `  font-weight: ${font.weight};`,
      `  font-style: ${font.style};`,
      "  font-display: swap;",
      "}",
    ].join("\n"),
  );
  return [
    `/* ${tokens.name} — generated from tokens.json */`,
    themeBlock(`:root, [data-theme="${first}"]`, first!),
    ...rest.map((mode) => themeBlock(`[data-theme="${mode}"]`, mode)),
    ...scopeBlocks(),
    [
      ":root {",
      ...flat.map((token) => `  ${cssVar(token.name)}: ${token.value};`),
      ...families.map(([key, stack]) => `  --font-${key}: ${stack};`),
      "}",
    ].join("\n"),
    ...styles,
    ...fonts,
  ]
    .join("\n\n")
    .concat("\n");
}

/** 列表族的全部 token 名（README 引用校验的命名空间）。 */
export function artifactTokenNames(): Set<string> {
  const tokens = artifactTokens();
  return new Set(
    [
      tokens.color,
      tokens.spacing,
      tokens.radius,
      tokens.size,
      tokens.shadow,
      tokens.zIndex,
    ].flatMap((family) => family.tokens.map((token) => token.name)),
  );
}

/**
 * README 里的 token 引用写作行内代码 `` `--<name>` ``（即 CSS 变量名；mobile className 去掉 `--` 加前缀）。
 * 返回引用了但不存在的名字，按出现顺序去重。围栏代码块不算。
 */
export function unknownTokenRefs(markdown: string, names: ReadonlySet<string>): string[] {
  const prose = markdown.replace(/^```[\s\S]*?^```/gm, "");
  const refs = [...prose.matchAll(/`--([A-Za-z0-9][A-Za-z0-9_.-]*)`/g)].map((match) => match[1]!);
  return [...new Set(refs)].filter((name) => !names.has(name));
}

function waiverSection(): string {
  const rows = colorEntries.flatMap(([name, token]) =>
    (token.contrast ?? []).flatMap((req) => {
      const waiver = req.contrastWaiver;
      if (!waiver) return [];
      const on = req.on.map((surface) =>
        typeof surface === "string"
          ? `\`--${surface}\``
          : `\`--${surface.tint}\`${surface.alpha === undefined ? "" : ` ${Math.round(surface.alpha * 100)}%`} / \`--${surface.over}\``,
      );
      const modes = waiver.modes?.join(", ") ?? "全部适用 mode";
      return [
        `| \`--${name}\` | ${on.join("、")} | ${modes} | ≥ ${waiver.min}:1 | ${waiver.reason} |`,
      ];
    }),
  );
  return [
    "## 对比度豁免",
    "",
    "本段由 `tooling/design-system` 从 `packages/design-tokens` 的 `contrastWaiver` 生成（ADR-0184 决策 4）。以下 pair 低于 WCAG 阈值、有意保留；其余文字类 token 在四个主题下均由 `packages/design-tokens` 的对比度闸断言达标。",
    "",
    "| token | 承载面 | 主题 | 仍守下限 | 理由 |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

/** 校验人写 README 的 token 引用并追加生成段；引用了不存在的 token 名直接抛错。 */
export function renderArtifactReadme(
  source: string = fs.readFileSync(README_SOURCE, "utf8"),
): string {
  const unknown = unknownTokenRefs(source, artifactTokenNames());
  if (unknown.length > 0) {
    throw new Error(
      `artifact README 引用了不存在的 token：${unknown.map((name) => `--${name}`).join(", ")}（源：tooling/design-system/artifact/README.md）`,
    );
  }
  return `${source.trimEnd()}\n\n${waiverSection()}\n`;
}
