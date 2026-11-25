/**
 * 原料层：色相、明度梯子、分类 ramp 与拼 CSS 色值的小工具。只被 `semantic` 引用。
 *
 * 结构沿用 Berth：web 语义槽写 oklch / color-mix；mobile 落 sRGB hex / rgba
 * （RN 不认 oklch）。mobile hex 是稿的 oklch 换算值，换算关系记在每档注释里。
 */

/** dark 面色相：285 偏紫中性黑。两壳 dark 梯子共用。 */
export const SURFACE_HUE = 285;

/** dark 面饱和度：两壳整条面梯子同一个 C。 */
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

/** 前景色半透明洗：叠在任何面上都成立。 */
export function foregroundWash(percent: number): string {
  return mix("transparent", ref("foreground"), percent);
}

/**
 * web dark 四级不透明面：bg .13 < card .18 < modal .22 < popover .25。
 * border = fill 叠 card 的明度。
 */
export const WEB_DARK_SURFACES: {
  readonly background: string;
  readonly card: string;
  readonly modal: string;
  readonly popover: string;
  readonly border: string;
} = {
  background: tinted(0.13, SURFACE_CHROMA),
  card: tinted(0.18, SURFACE_CHROMA),
  modal: tinted(0.22, SURFACE_CHROMA),
  popover: tinted(0.25, SURFACE_CHROMA),
  border: tinted(0.3, SURFACE_CHROMA),
} as const;

/** web 控件填充：`foregroundWash` 的百分比，叠在任何面上都成立。 */
export const WEB_FILLS = {
  dark: { fill: 12, fill2: 8, fill3: 4 },
  light: { fill: 8, fill2: 6, fill3: 4 },
} as const;

/** mobile dark 面阶梯：n0–n2 与 web bg / card / modal 同明度同色相。 */
export const MOBILE_DARK_SURFACES = {
  n0: "#07070c", // oklch(0.13 0.012 285)
  n1: "#111117", // oklch(0.18 0.012 285)
  n2: "#1a1a20", // oklch(0.22 0.012 285)
  n4: "#2a2b31", // oklch(0.29 0.012 285)
  border: "#15151b", // oklch(0.2 0.012 285)
} as const;

/** mobile light 面：Apple semantic background 原值。 */
export const MOBILE_LIGHT_SURFACES = {
  canvas: "#ffffff",
  grouped: "#f2f2f7",
  card: "#ffffff",
  panel: "#f2f2f7",
  chat: "#f9f9fb",
  border: "#d2d2d2",
} as const;

/** mobile 控件填充：Apple systemFill / secondary / tertiary 原值。 */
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
 * 分类序列色 ramp：蓝 / 橙 / 黄 / 红 / 绿。index 0/1 是最常见的那对，别调序。
 * dark 彩度上限 C=0.17；黄的可用高明度区更窄，别把 L 拉平。
 */
export const CHART_HUES = [250, 55, 90, 25, 150] as const;

export const CHART_RAMP: {
  readonly light: readonly [string, string, string, string, string];
  readonly dark: readonly [string, string, string, string, string];
} = {
  light: [
    oklch(0.58, 0.15, 250),
    oklch(0.625, 0.15, 55),
    oklch(0.7, 0.1388, 90),
    oklch(0.58, 0.15, 25),
    oklch(0.58, 0.15, 150),
  ],
  dark: [
    oklch(0.68, 0.17, 250),
    oklch(0.72, 0.17, 55),
    oklch(0.8575, 0.17, 90),
    oklch(0.7175, 0.17, 25),
    oklch(0.72, 0.17, 150),
  ],
} as const;

/** 状态色（非交易语义提示），对白底 / 深底过 AA。 */
export const STATUS: {
  readonly success: {
    readonly light: string;
    readonly dark: string;
  };
  readonly warning: {
    readonly light: string;
    readonly dark: string;
  };
  readonly info: {
    readonly light: string;
    readonly dark: string;
  };
  /** Agent「进行中」专用蓝；蓝色只表示进行中（设计决策）。 */
  readonly working: {
    readonly light: string;
    readonly dark: string;
  };
  readonly destructive: {
    readonly light: string;
    readonly dark: string;
  };
} = {
  success: { light: oklch(0.48, 0.121, 154), dark: oklch(0.6776, 0.1593, 153.93) },
  warning: { light: oklch(0.447, 0.11, 55), dark: oklch(0.7573, 0.1671, 54.84) },
  info: { light: oklch(0.54, 0.102, 225), dark: oklch(0.78, 0.12, 225) },
  working: { light: oklch(0.5461, 0.2152, 262.88), dark: oklch(0.7126, 0.1495, 262.24) },
  destructive: { light: oklch(0.5715, 0.2, 25), dark: oklch(0.6951, 0.1805, 12.34) },
} as const;
