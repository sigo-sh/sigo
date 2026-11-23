/**
 * 配色档 × 冷暖涨跌轴的具体色值——全仓单一出处（ADR-0139 决策⑥）。
 *
 * 手填的 hex 只有 `TRADE_PALETTES` 里的 6 个（设计稿 dark 口径）。文字口径与填充口径
 * **两档同值**：light 不再压暗（ADR-0366，取代 0139 决策⑦的 AA 派生），字号/承载面
 * 不改变涨跌色；可读性代价与豁免写在该 ADR。填充口径（`--long-rgb`/`--*-wash`、K线蜡烛）
 * 本就取原值。
 *
 * `resolveTradeColorProperties` 供 `useApplyTradeTheme` 把结果当 CSS 自定义属性写到
 * `documentElement`（全 App 走 `--long`/`--short` 继承）；`resolveCandleColors` 供 TradingView
 * K线——隔离 iframe 内读不到父页 CSS 变量，`overrides` 需要字面色值，故仍需 JS 侧直出具体
 * hex，但底层复用同一张表，不是独立孪生。
 */
import type { ColorPreference, UpTone } from "./store/tradeSettingsSchema";

/** 涨跌色要解析在哪个明暗主题下——两档已同值，仍保留该参数供解析器与首屏镜像表共用形状。 */
export type ColorTheme = "dark" | "light";

/**
 * 三档配色的冷色 / 暖色有序对——**全仓唯一手填 hex**，取设计稿 dark 口径
 * （`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-colors.jsx`）。
 */
export const TRADE_PALETTES: Readonly<Record<ColorPreference, { cool: string; warm: string }>> = {
  classic: { cool: "#2ebd85", warm: "#f6465d" },
  brand: { cool: "#32D3D6", warm: "#F75B6D" },
  colorblind: { cool: "#3B9EFF", warm: "#FFA53B" },
};

export interface TradeTones {
  /** 涨/多色。 */
  readonly long: string;
  /** 跌/空色。 */
  readonly short: string;
}

/** 涨跌色原值：冷暖轴决定谁是 long，主题不参与（文字与填充共用，ADR-0366）。 */
export function resolveFillTones(preference: ColorPreference, upTone: UpTone): TradeTones {
  const { cool, warm } = TRADE_PALETTES[preference];
  return upTone === "cool" ? { long: cool, short: warm } : { long: warm, short: cool };
}

/** 文字口径：与填充同值，两档同色（ADR-0366 取代 0139 决策⑦的 light AA 派生）。 */
function resolveTextTones(
  preference: ColorPreference,
  upTone: UpTone,
  _theme: ColorTheme,
): TradeTones {
  return resolveFillTones(preference, upTone);
}

function hexToRgbTriplet(hex: string): string {
  const value = parseInt(hex.slice(1), 16);
  return `${(value >> 16) & 0xff}, ${(value >> 8) & 0xff}, ${value & 0xff}`;
}

/** 渐变起始色的透明度——镜像 `@sigla/uikit` theme.css dark 档 `--long-wash` 的既有取值。 */
const WASH_ALPHA = 0.2;

export interface TradeColorProperties {
  readonly "--long": string;
  readonly "--long-rgb": string;
  readonly "--long-wash": string;
  readonly "--short": string;
  readonly "--short-rgb": string;
  readonly "--short-wash": string;
}

/**
 * 解析出根元素要写的涨跌色 CSS 自定义属性。
 * 本体（`--long`/`--short`）走文字口径，RGB 分量与渐变起始色走填充口径。
 */
export function resolveTradeColorProperties(
  preference: ColorPreference,
  upTone: UpTone,
  theme: ColorTheme,
): TradeColorProperties {
  const text = resolveTextTones(preference, upTone, theme);
  const fill = resolveFillTones(preference, upTone);
  const longRgb = hexToRgbTriplet(fill.long);
  const shortRgb = hexToRgbTriplet(fill.short);
  return {
    "--long": text.long,
    "--long-rgb": longRgb,
    "--long-wash": `rgba(${longRgb}, ${WASH_ALPHA})`,
    "--short": text.short,
    "--short-rgb": shortRgb,
    "--short-wash": `rgba(${shortRgb}, ${WASH_ALPHA})`,
  };
}

export type TradeTextTonesTable = Readonly<
  Record<ColorPreference, Readonly<Record<UpTone, Readonly<Record<ColorTheme, TradeTones>>>>>
>;

/**
 * 各档 × 冷暖 × 明暗的文字口径色全表——首屏防闪脚本的手抄镜像以此为准（test 钉死）。
 * 两档同值（ADR-0366）；保留明暗两键是为了与 web 首屏镜像、mobile 查表下标共用形状。
 */
export function tradeTextTonesTable(): TradeTextTonesTable {
  return Object.fromEntries(
    (Object.keys(TRADE_PALETTES) as ColorPreference[]).map((preference) => [
      preference,
      {
        cool: {
          dark: resolveTextTones(preference, "cool", "dark"),
          light: resolveTextTones(preference, "cool", "light"),
        },
        warm: {
          dark: resolveTextTones(preference, "warm", "dark"),
          light: resolveTextTones(preference, "warm", "light"),
        },
      },
    ]),
  ) as TradeTextTonesTable;
}

export interface CandleColors {
  /** 上涨蜡烛色 = 当前配色档的「涨」色（填充口径）。 */
  readonly up: string;
  /** 下跌蜡烛色 = 当前配色档的「跌」色（填充口径）。 */
  readonly down: string;
}

/**
 * K线涨/跌色——与 `--long`/`--short` 同源（同一张 `TRADE_PALETTES`、同一根冷暖轴），
 * 取填充口径；ADR-0366 后文字口径也同值，两档一致。
 */
export function resolveCandleColors(preference: ColorPreference, upTone: UpTone): CandleColors {
  const { long, short } = resolveFillTones(preference, upTone);
  return { up: long, down: short };
}
