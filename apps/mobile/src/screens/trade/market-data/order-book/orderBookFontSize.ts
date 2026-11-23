import BigNumber from "bignumber.js";

// 盘口定宽格子里长价格的降字号规则（SIGLA-592）——平台中立纯函数，无 React。

/** 字号降到此值仍放不下才截断（不允许折行）。低于这个尺寸盘口已不可读，截断更诚实。 */
const MIN_FONT_SIZE = 6;

/**
 * 等宽字体的字符宽度 / 字号比。盘口三列与中缝都用 `font-mono*`，等宽字体单字符 advance
 * 与字号成定比，故一个常数即可换算「N 个字符要多少宽度」。
 *
 * 标定：iPhone 17 模拟器实测，`0.00014843`（10 字符）@10pt 放不进 52pt 价格列（会截断成
 * `0.00014…`），即 advance > 5.2pt / 字符 → 比值 > 0.52；取 0.6（等宽字体通行值）后同一串
 * 价格在 52pt 内完整显示，perps ETH 的短价格仍保持 10pt 基准，两页均已截图复核。
 */
const MONO_ADVANCE_RATIO = 0.6;

/**
 * 定宽格子里放长价格时该用多大字号（pt）。
 *
 * 为什么自己算而不用 RN 的 `adjustsFontSizeToFit`：该 prop 在 RN 0.81 + Fabric 下，系统字体
 * 处于辅助功能档位时会把字形压塌成几乎不可读（实测 iPhone 17 / accessibility-XXXL；固定宽度
 * 与 flex 宽度、开或关 `allowFontScaling` 四种组合全中），见 SIGLA-592 的实测记录。自己按
 * 字符数算是确定性的：同一串价格在任何系统字体档位下都得到同一字号。
 *
 * 行高不受本函数影响——由调用处的显式 `lineHeight` 钉死，这正是 SIGLA-591 要的稳定输入。
 */
export function resolveBookFontSize({
  length,
  boxWidth,
  baseFontSize,
}: {
  readonly length: number;
  readonly boxWidth: number;
  readonly baseFontSize: number;
}): number {
  if (length <= 0) return baseFontSize;
  const fits = boxWidth / (length * MONO_ADVANCE_RATIO);
  if (fits >= baseFontSize) return baseFontSize;
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- layout 字号截到 0.01pt，不是金额展示
  const truncated = new BigNumber(fits).decimalPlaces(2, BigNumber.ROUND_DOWN).toNumber();
  return Math.max(MIN_FONT_SIZE, truncated);
}
