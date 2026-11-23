/**
 * teamAccent —— 赛事卡两个队伍按钮的**品牌色判定 + 撞色回退 + 字色亮度钳制**（PRD D10 / D11）。
 *
 * 官方用法实测：按钮 = 队色作字色 + **同色遮罩**（亮色 10% / 暗色 20%），原样用 gamma 的 hex、零校正。
 * 我们照它的用法，但**不照抄它的失效态**：
 *
 * - **撞色 ⇒ 两侧一起回退中性**。按钮上色的唯一功能就是区分两队，两队同色时它 100% 失效，此时上色不如
 *   不上；只退一侧会让「有色 = 某种状态」这个错误暗示留在卡上。官方在野实测六张卡撞色两次（≈33%）。
 * - **判据是 OKLab 欧氏色差、不是色相差**：`#f54336` vs `#f54336` 与 `#134F89` vs `#364B88` 两对的色相差
 *   分别是 0 与 ~16°，深浅撞色靠色相根本测不出来。
 * - **字色钳 OKLCH 明度**（暗色主题设下限、亮色主题设上限），**遮罩底色不钳**：`#134F89` 当字色在黑底上
 *   实测不可读，这与队色数据无关、是纯渲染问题，只该在字色那一路修。
 *
 * 阈值/钳位取值见各常量注释。**队色 hex 来自 API 是数据不是设计**，运行时值进 style 不违反「禁写死 hex」。
 *
 * 纯函数、React-free（domain 铁律）；无独立对外出口，行为由 `predictionCard` 的投影测试观察
 * （PRD Testing Decisions「缝越少越好」）。
 */

/** 一侧按钮的配色（缺色 / 撞色回退时整个为 null，壳出中性按钮）。 */
export interface TeamAccent {
  /**
   * 遮罩底色 = gamma 原样队色（只归一化成 `#rrggbb` 小写语法，**不做明度校正**——PRD D11 明文
   * 「底色遮罩不受钳制」：遮罩只有 10~20% 不透明度，深色在两个主题上都读得出来）。
   */
  readonly surface: string;
  /** 亮色主题字色（OKLCH，钳明度**上限**）。 */
  readonly textLight: string;
  /** 暗色主题字色（OKLCH，钳明度**下限**）。 */
  readonly textDark: string;
}

/**
 * 两侧一起回退的 OKLab 欧氏色差阈值。三对实测夹具定出来的：`#f54336`/`#f54336` = 0、
 * `#134F89`/`#364B88` = 0.031（都得回退）、`#107040`/`#3e7fe0` = 0.250（得保留）。0.1 落在两档正中间，
 * 两侧都留着一个数量级的余量。
 */
const COLLISION_DISTANCE = 0.1;

/**
 * 暗色主题字色的明度下限。取值对齐 theme.css `.dark` 的分类色 ramp 下沿（`--chart-*` L ∈ 0.68~0.86）——
 * 那批色就是为「在 `--background` L=0.10 / `--card` L=0.19 上分得开」调出来的。
 */
const DARK_TEXT_MIN_L = 0.68;

/**
 * 亮色主题字色的明度上限。对齐 `:root` 分类色 ramp（L ∈ 0.58~0.70），取偏保守的一档——白卡面上字要压得住。
 */
const LIGHT_TEXT_MAX_L = 0.62;

/** gamma 队色形态实测恒 `#rrggbb`；`#` 可缺、大小写不限，其余（`rgb()` / 命名色 / 短 hex）一律不认。 */
const HEX_COLOR = /^#?([0-9a-f]{6})$/i;

interface Oklab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

interface ParsedColor {
  /** 归一化后的 `#rrggbb`（小写）。 */
  readonly hex: string;
  readonly lab: Oklab;
}

/** sRGB 分量（0..255）→ 线性光。 */
function toLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** 一段 hex（两位）→ 0..255。 */
function channelAt(hex: string, offset: number): number {
  return parseInt(hex.slice(offset, offset + 2), 16);
}

/** sRGB hex → OKLab（Björn Ottosson 的标准矩阵）。 */
function hexToOklab(hex: string): Oklab {
  const r = toLinear(channelAt(hex, 0));
  const g = toLinear(channelAt(hex, 2));
  const b = toLinear(channelAt(hex, 4));
  const lms1 = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const lms2 = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const lms3 = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * lms1 + 0.793617785 * lms2 - 0.0040720468 * lms3,
    a: 1.9779984951 * lms1 - 2.428592205 * lms2 + 0.4505937099 * lms3,
    b: 0.0259040371 * lms1 + 0.7827717662 * lms2 - 0.808675766 * lms3,
  };
}

function parseColor(color: string | null): ParsedColor | null {
  if (color === null) return null;
  const hex = HEX_COLOR.exec(color)?.[1]?.toLowerCase();
  if (hex === undefined) return null;
  return { hex: `#${hex}`, lab: hexToOklab(hex) };
}

/** 两色在 OKLab 里的欧氏距离（感知均匀空间 ⇒ 一个阈值跨全色相通用）。 */
function oklabDistance(x: Oklab, y: Oklab): number {
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

/**
 * 队色的彩度/色相 + 调用方给定的明度 → CSS 色串。**吐 `oklch()` 而不是转回 hex**：抬明度会把色推出
 * sRGB 色域，色域映射交给浏览器做（CSS Color 4 原生行为），我们不自己写一套会把高彩度色 clip 成浑浊色
 * 的近似。
 */
function oklchText(lab: Oklab, lightness: number): string {
  const chroma = Math.hypot(lab.a, lab.b);
  // 灰轴上 atan2 无定义（且色相无意义）；360 取模把 atan2 的负角折回 CSS 的 0..360。
  const hue = ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;
  // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- CSS oklch() 颜色值，不是本地化数字展示
  return `oklch(${lightness.toFixed(4)} ${chroma.toFixed(4)} ${hue.toFixed(2)})`;
}

function toAccent(color: ParsedColor): TeamAccent {
  const { l } = color.lab;
  return {
    surface: color.hex,
    // 各主题只钳自己那一头：亮色档压上限、暗色档抬下限，另一头一律原样（钳制是单向的）。
    textLight: oklchText(color.lab, Math.min(l, LIGHT_TEXT_MAX_L)),
    textDark: oklchText(color.lab, Math.max(l, DARK_TEXT_MIN_L)),
  };
}

/**
 * 两队队色 → 两侧按钮配色。缺色 / 认不出的 hex ⇒ **该侧**为 null（另一侧不受牵连，PRD D7 逐项独立降级）；
 * 两色色差低于阈值 ⇒ **两侧一起**为 null。
 */
export function resolveTeamAccents(
  colorA: string | null,
  colorB: string | null,
): readonly [TeamAccent | null, TeamAccent | null] {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  if (a !== null && b !== null && oklabDistance(a.lab, b.lab) < COLLISION_DISTANCE) {
    return [null, null];
  }
  return [a === null ? null : toAccent(a), b === null ? null : toAccent(b)];
}
