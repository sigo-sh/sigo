/**
 * 色值求值器：把 token 字面量（hex / rgba / oklch / color-mix / var() / transparent）落成 sRGB，
 * 供对比度闸（`tooling/tests/design-tokens.test.mjs`）量 WCAG 2 对比度。零依赖；OKLab 公式取 Björn Ottosson 规范
 * （https://bottosson.github.io/posts/oklab/），合成口径同浏览器：alpha 在 gamma 编码的 sRGB 上插值。
 */

/** gamma 编码的 sRGB（0~1，可越界 = 出色域）+ alpha。 */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly alpha: number;
}

interface Oklch {
  readonly l: number;
  readonly c: number;
  /** 角度制。 */
  readonly h: number;
  readonly alpha: number;
}

/** `var(--name)` 的解析回调：返回被引用 token 的字面量。 */
export type RefResolver = (name: string) => string;

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, alpha: 0 };
const GAMUT_EPSILON = 1e-4;
const ACHROMATIC = 1e-4;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * Math.sign(v) * Math.abs(v) ** (1 / 2.4) - 0.055;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function oklchToRgba({ l, c, h, alpha }: Oklch): Rgba {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: toGamma(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    g: toGamma(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    b: toGamma(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
    alpha,
  };
}

function rgbaToOklch({ r, g, b, alpha }: Rgba): Oklch {
  const [lr, lg, lb] = [r, g, b].map(toLinear) as [number, number, number];
  const l_ = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m_ = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s_ = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  return { l: L, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180) / Math.PI, alpha };
}

/** 按顶层逗号切参数（跳过括号内的逗号）。 */
function splitArgs(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      out.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out;
}

function functionBody(value: string, name: string): string | undefined {
  if (!value.startsWith(`${name}(`) || !value.endsWith(")")) return undefined;
  return value.slice(name.length + 1, -1).trim();
}

const parsePercent = (token: string) =>
  token.endsWith("%") ? Number(token.slice(0, -1)) / 100 : Number(token);

/**
 * CSS `color-mix(in oklch, A [p%], B [q%])`：缺省百分比互补；premultiplied alpha 插值，
 * 无彩色一方的色相是 powerless，取另一方（CSS Color 4 §12.4）。
 */
function colorMix(body: string, ref: RefResolver): Rgba {
  const [space, ...parts] = splitArgs(body);
  if (space !== "in oklch" || parts.length !== 2) throw new Error(`不支持的 color-mix：${body}`);
  const items = parts.map((part) => {
    const m = part.match(/^(.*?)\s+([\d.]+%)$/);
    return m ? { color: m[1]!, weight: parsePercent(m[2]!) } : { color: part, weight: undefined };
  });
  const [first, second] = items as [(typeof items)[0], (typeof items)[0]];
  const w2 = second.weight ?? (first.weight === undefined ? 0.5 : 1 - first.weight);
  const w1 = first.weight ?? 1 - w2;
  const a = rgbaToOklch(parseColor(first.color, ref));
  const b = rgbaToOklch(parseColor(second.color, ref));
  const alpha = a.alpha * w1 + b.alpha * w2;
  if (alpha === 0) return TRANSPARENT;
  const aHue = a.c < ACHROMATIC || a.alpha === 0;
  const bHue = b.c < ACHROMATIC || b.alpha === 0;
  let h1 = aHue ? b.h : a.h;
  const h2 = bHue ? a.h : b.h;
  if (h2 - h1 > 180) h1 += 360;
  else if (h1 - h2 > 180) h1 -= 360;
  const pre = (x: number, y: number) => (x * a.alpha * w1 + y * b.alpha * w2) / alpha;
  return oklchToRgba({
    l: pre(a.l, b.l),
    c: pre(a.c, b.c),
    h: h1 * w1 + h2 * w2,
    alpha,
  });
}

/** 解析一个 token 字面量。`ref` 解析 `var(--x)`（随作用域重解析的引用）。 */
export function parseColor(raw: string, ref: RefResolver): Rgba {
  const value = raw.trim();
  if (value === "transparent") return TRANSPARENT;
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    const n = parseInt(value.slice(1), 16);
    return {
      r: ((n >> 16) & 0xff) / 255,
      g: ((n >> 8) & 0xff) / 255,
      b: (n & 0xff) / 255,
      alpha: 1,
    };
  }
  const varName = value.match(/^var\(--([a-z0-9-]+)\)$/)?.[1];
  if (varName) return parseColor(ref(varName), ref);
  const rgba = functionBody(value, "rgba") ?? functionBody(value, "rgb");
  if (rgba !== undefined) {
    const [r, g, b, alpha = "1"] = splitArgs(rgba);
    return {
      r: Number(r) / 255,
      g: Number(g) / 255,
      b: Number(b) / 255,
      alpha: parsePercent(alpha),
    };
  }
  const oklch = functionBody(value, "oklch");
  if (oklch !== undefined) {
    const [channels, alpha = "1"] = oklch.split("/").map((part) => part.trim()) as [
      string,
      string?,
    ];
    const [l, c, h] = channels.split(/\s+/).map(Number) as [number, number, number];
    return oklchToRgba({ l, c, h, alpha: parsePercent(alpha) });
  }
  const mix = functionBody(value, "color-mix");
  if (mix !== undefined) return colorMix(mix, ref);
  throw new Error(`不支持的色值：${value}`);
}

/** 是否落在 sRGB 色域内（不做 clamp；出域的色各浏览器 gamut mapping 不一）。 */
export function isInGamut({ r, g, b }: Rgba): boolean {
  return [r, g, b].every((v) => v >= -GAMUT_EPSILON && v <= 1 + GAMUT_EPSILON);
}

/** 把 `top` 按其 alpha 合成到 `bottom` 上（浏览器口径：gamma sRGB 线性插值）。 */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.alpha;
  const mixChannel = (t: number, b: number) => clamp01(t) * a + clamp01(b) * (1 - a);
  return {
    r: mixChannel(top.r, bottom.r),
    g: mixChannel(top.g, bottom.g),
    b: mixChannel(top.b, bottom.b),
    alpha: a + bottom.alpha * (1 - a),
  };
}

/** 以 alpha 覆写颜色本身的不透明度（Tailwind `bg-x/15` 修饰符）。 */
export function withAlpha(color: Rgba, alpha: number): Rgba {
  return { ...color, alpha: color.alpha * alpha };
}

/** 相对亮度（WCAG 2）；面阶梯「谁比谁亮」的序关系闸也用它。 */
export function relativeLuminance({ r, g, b }: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(clamp01(v))) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** WCAG 2 对比度：(较亮 + 0.05) / (较暗 + 0.05)。两个参数都须不透明（先 `composite`）。 */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}
