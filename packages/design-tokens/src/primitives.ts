/**
 * 原料层：色相、明度梯子、分类 ramp 与几个拼 CSS 色值的小工具。只被 `semantic` 引用，壳不直接消费。
 *
 * 格式约定沿用 ADR-0056 决策 3：web 语义槽写 oklch / color-mix；mobile 落 sRGB hex / rgba
 * （RN 不认 oklch）。mobile hex 是稿的 oklch 换算值，换算关系记在每档注释里。
 */

/** dark 面色相（ADR-0118 Addendum 2026-10-31：262 冷蓝 → 285 偏紫中性黑）：两壳 dark 梯子共用。 */
export const SURFACE_HUE = 285;

/** dark 面饱和度：两壳整条面梯子同一个 C，亮面不再比暗面更显紫（ADR-0118 Addendum 4）。 */
export const SURFACE_CHROMA = 0.012;

export function neutral(lightness: number): string {
  return `oklch(${lightness} 0 0)`;
}

export function tinted(lightness: number, chroma: number): string {
  return `oklch(${lightness} ${chroma} ${SURFACE_HUE})`;
}

export function oklch(lightness: number, chroma: number, hue: number): string {
  return `oklch(${lightness} ${chroma} ${hue})`;
}

/** 引用另一个 web token（`var(--name)`），随作用域重解析。 */
export function ref(token: string): string {
  return `var(--${token})`;
}

export function mix(base: string, over: string, percent: number): string {
  return `color-mix(in oklch, ${base}, ${over} ${percent}%)`;
}

/** 前景色半透明洗：叠在任何面上都成立，light / dark 只差比例。 */
export function foregroundWash(percent: number): string {
  return mix("transparent", ref("foreground"), percent);
}

/**
 * web dark 四级不透明面（ADR-0223 决策 2）：bg .13 < card .18 < modal .22 < popover .25，越高越亮，
 * 抬升 < 浮层与 z 刻度一致。popover 初值 .26 下涨跌文字（trade-settings 色）只到 4.40，按对比度闸压到 .25。控件填充与交互态不再占面阶梯，走半透明 `WEB_FILLS`。
 * border = fill 叠 card 的明度（沿用 ADR-0118 起 border 与 accent 同明度的关系）；chartControl 只给 TradingView chrome。
 */
export const WEB_DARK_SURFACES = {
  background: tinted(0.13, SURFACE_CHROMA),
  card: tinted(0.18, SURFACE_CHROMA),
  modal: tinted(0.22, SURFACE_CHROMA),
  popover: tinted(0.25, SURFACE_CHROMA),
  border: tinted(0.3, SURFACE_CHROMA),
  chartControl: tinted(0.38, SURFACE_CHROMA),
} as const;

/**
 * web 控件填充（ADR-0223 决策 2）：`foregroundWash` 的百分比，叠在任何面上都成立。
 * 取值沿用 ADR-0223 之前实色面「比 card 亮多少」的差值（dark：accent +.12 / secondary +.075 / well +.04），
 * 再受 `muted-foreground` 在 fill 叠 popover 上 ≥ 4.5 约束（contrast.test.ts）。
 */
export const WEB_FILLS = {
  dark: { fill: 12, fill2: 8, fill3: 4 },
  light: { fill: 8, fill2: 6, fill3: 4 },
} as const;

/**
 * mobile dark 面阶梯（ADR-0118 Addendum 2026-10-31）：n0–n2 与 web bg / card / modal 同明度同色相，
 * 不再比 web 亮一档，饱和度同取 `SURFACE_CHROMA`；边框 = 所在层 + .02。
 */
export const MOBILE_DARK_SURFACES = {
  n0: "#07070c", // oklch(0.13 0.012 285)
  n1: "#111117", // oklch(0.18 0.012 285)
  n2: "#1a1a20", // oklch(0.22 0.012 285)；n3 由 fill 叠 card 得到，不再单列
  n4: "#2a2b31", // oklch(0.29 0.012 285)：填充框里的实心键（chip），须亮过 fill 叠 card
  border: "#15151b", // oklch(0.2 0.012 285) = n1 + .02
} as const;

/**
 * mobile light 面（ADR-0195 决策 1 / 3），取 Apple semantic background 原值：
 * grouped 屏灰底 + 白卡浮起；plain 屏白底 + 灰内容面板；chat 屏浅灰底 + 灰气泡（同 panel）。
 */
export const MOBILE_LIGHT_SURFACES = {
  canvas: "#ffffff", // Apple systemBackground
  grouped: "#f2f2f7", // Apple systemGroupedBackground
  card: "#ffffff", // Apple secondarySystemGroupedBackground
  panel: "#f2f2f7", // Apple secondarySystemBackground：plain 底上的内容面板
  // chat 屏底：很浅的灰，给白色浮起控件留反差；气泡沿用 panel——再深 muted / warning / info 文字就不过 4.5
  // （ADR-0195 Addendum 2026-10-26）
  chat: "#f9f9fb",
  border: "#d2d2d2", // oklch(0.865 0 0)
} as const;

/**
 * mobile 控件填充（ADR-0195 决策 2）：半透明，叠在任何面上都成立，不随承载面重调。
 * light 取 Apple systemFill / secondary / tertiary 原值；dark 按「叠在 card n1 上 ≈ n3 / n2」反求
 * （Apple 的 dark 值以纯黑为底，搬到 hue 285 梯子上会亮出一档）。
 */
export const MOBILE_FILLS = {
  light: {
    fill: "rgba(120,120,128,0.2)",
    fill2: "rgba(120,120,128,0.16)",
    fill3: "rgba(118,118,128,0.12)",
  },
  dark: {
    fill: "rgba(120,120,128,0.16)",
    fill2: "rgba(120,120,128,0.08)",
    fill3: "rgba(118,118,128,0.06)",
  },
} as const;

/**
 * 分类序列色 ramp（ADR-0056 Addendum）：色相钉死 蓝 / 橙 / 黄 / 红 / 绿——index 0/1 是 2 腿事件最常见的那对，别调序。
 * dark 档彩度上限 C=0.17，明度取「能容纳该 C 且离 0.72 最近」的档；⚠️ 别把 L 拉平：
 * 高彩度的黄只存在于高明度区，钉回 0.72 会被 clip 成浑浊芥末。
 */
export const CHART_HUES = [250, 55, 90, 25, 150] as const;

export const CHART_RAMP = {
  light: [
    oklch(0.58, 0.15, 250),
    oklch(0.625, 0.15, 55),
    oklch(0.7, 0.1388, 90), // 白底上黄本就难，C 只能到 0.1388
    oklch(0.58, 0.15, 25),
    oklch(0.58, 0.15, 150),
  ],
  dark: [
    oklch(0.68, 0.17, 250),
    oklch(0.72, 0.17, 55),
    oklch(0.8575, 0.17, 90), // H90 的色域上沿
    oklch(0.7175, 0.17, 25),
    oklch(0.72, 0.17, 150),
  ],
} as const;

/**
 * 状态色（非交易语义提示）。light 档保 hue、尽量保 chroma，压到对白底 / 页底过 AA（ADR-0118 /
 * SIGLA-1156）；出 sRGB 色域时降 chroma 进域（SIGLA-1579：warning / info 曾「只压 L」压出域）。
 */
export const STATUS = {
  success: { light: oklch(0.48, 0.121, 154), dark: oklch(0.6776, 0.1593, 153.93) },
  warning: { light: oklch(0.447, 0.11, 55), dark: oklch(0.7573, 0.1671, 54.84) },
  info: { light: oklch(0.54, 0.102, 225), dark: oklch(0.78, 0.12, 225) },
  destructive: { light: oklch(0.5715, 0.2, 25), dark: oklch(0.6951, 0.1805, 12.34) },
} as const;
