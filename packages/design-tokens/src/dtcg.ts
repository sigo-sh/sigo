/**
 * DTCG（Design Tokens Community Group Format Module 2025.10）互通产物 `docs/design-system/tokens.dtcg.json`。
 * 只作输出，不作来源：TS 源里的派生函数、对比度元数据和 absent 原因 DTCG 表达不了。
 *
 * 结构：顶层六个 mode 组（`web-dark` …），各含 `color`（`$type: color`）与 `elevation`（`$type: shadow`）。
 * 整值引用 `var(--x)` 写成同 mode 的别名 `{<mode>.color.x}`；`color-mix()` 等派生值落成 sRGB。
 * 该档 absent 的 token 不产出，原因记在 mode 组的 `$extensions["dev.sigo"].absent`。
 */
import { type TokenEntry, tokenCatalog } from "./catalog.ts";
import { parseColor, type Rgba } from "./color.ts";
import { isAbsent, MODES, type Mode } from "./modes.ts";
import { tokenColor } from "./resolve.ts";
import { elevationLevel } from "./rules.ts";

export const DTCG_EXTENSION = "dev.sigo";

export interface DtcgColor {
  readonly colorSpace: "srgb";
  readonly components: readonly [number, number, number];
  readonly alpha: number;
  readonly hex: string;
}

export interface DtcgDimension {
  readonly value: number;
  readonly unit: "px";
}

export interface DtcgShadowLayer {
  readonly color: DtcgColor;
  readonly offsetX: DtcgDimension;
  readonly offsetY: DtcgDimension;
  readonly blur: DtcgDimension;
  readonly spread: DtcgDimension;
  readonly inset?: true;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number, digits: number) => Number(value.toFixed(digits));

export function dtcgColor({ r, g, b, alpha }: Rgba): DtcgColor {
  const components = [r, g, b].map((channel) => round(clamp01(channel), 4)) as [
    number,
    number,
    number,
  ];
  const hex = `#${[r, g, b]
    .map((channel) =>
      Math.round(clamp01(channel) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
  return { colorSpace: "srgb", components, alpha: round(clamp01(alpha), 3), hex };
}

/** 按顶层逗号切（跳过括号里的逗号）。 */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function px(raw: string): DtcgDimension {
  const match = /^(-?\d*\.?\d+)(px)?$/.exec(raw);
  if (!match || (match[2] === undefined && Number(match[1]) !== 0)) {
    throw new Error(`阴影长度只认 px：${raw}`);
  }
  return { value: Number(match[1]), unit: "px" };
}

/** CSS `box-shadow` 串 → DTCG shadow 层数组；`none` 是空数组。 */
export function dtcgShadow(css: string): DtcgShadowLayer[] {
  if (css.trim() === "none") return [];
  return splitTopLevel(css).map((layer) => {
    const colorMatch = /(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8})/.exec(layer);
    if (!colorMatch?.[1]) throw new Error(`阴影缺颜色：${layer}`);
    const color = dtcgColor(
      parseColor(colorMatch[1], (name) => {
        throw new Error(`阴影颜色不应引用 token：${name}`);
      }),
    );
    const words = layer.replace(colorMatch[1], " ").trim().split(/\s+/);
    const inset = words[0] === "inset";
    const lengths = (inset ? words.slice(1) : words).map(px);
    const [offsetX, offsetY, blur = { value: 0, unit: "px" }, spread = { value: 0, unit: "px" }] =
      lengths;
    if (!offsetX || !offsetY || lengths.length > 4) throw new Error(`阴影长度个数不对：${layer}`);
    return inset
      ? { color, offsetX, offsetY, blur, spread, inset: true }
      : { color, offsetX, offsetY, blur, spread };
  });
}

function colorValue(entry: TokenEntry, mode: Mode): unknown {
  const raw = entry.values[mode];
  if (isAbsent(raw)) throw new Error(`${entry.name} 在 ${mode} absent`);
  const alias = /^var\(--([\w-]+)\)$/.exec(raw);
  if (alias) return `{${mode}.color.${alias[1]}}`;
  const color = tokenColor(entry.name, mode);
  if (!color) throw new Error(`${mode} ${entry.name} 无法求值`);
  return dtcgColor(color);
}

function modeGroup(entries: readonly TokenEntry[], mode: Mode): Record<string, unknown> {
  const color: Record<string, unknown> = { $type: "color" };
  const elevation: Record<string, unknown> = { $type: "shadow" };
  const absent: Record<string, string> = {};
  for (const entry of entries) {
    const raw = entry.values[mode];
    if (isAbsent(raw)) {
      absent[entry.name] = raw.absent;
      continue;
    }
    if (entry.kind === "color") {
      color[entry.name] = { $value: colorValue(entry, mode), $description: entry.usage };
    } else {
      elevation[elevationLevel(entry.name)] = {
        $value: dtcgShadow(raw),
        $description: entry.usage,
      };
    }
  }
  return {
    $description: `Sigo ${mode}：platform × scheme 的一档。`,
    $extensions: { [DTCG_EXTENSION]: { absent } },
    color,
    elevation,
  };
}

export function renderDtcg(
  entries: readonly TokenEntry[] = tokenCatalog(),
): Record<string, unknown> {
  return {
    $description:
      "生成产物，勿手改。由 packages/design-tokens/scripts/generate.ts 生成，源是 packages/design-tokens/src（TS）；改源后运行 pnpm tokens:generate。",
    ...Object.fromEntries(MODES.map((mode) => [mode, modeGroup(entries, mode)])),
  };
}

export function renderDtcgJson(): string {
  return `${JSON.stringify(renderDtcg(), null, 2)}\n`;
}
