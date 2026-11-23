/**
 * OHLC 读数行的取值口径（SIGLA-545）。
 *
 * **Vol 是 base 资产数量，不是 USD 名义额。** HL candle 的 `v` 官方定义就是
 * “volume (base unit)”（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions），
 * 也正是 TradingView bar 的 `volume` 字段来源（`createCandleDatafeed` 直拷 `c.v`）。
 * 换算成 USD 需要逐笔成交价，单根 bar 只有 OHLC 四个价——用其中任何一个乘一乘都是**造**出来的
 * 名义额，故不换算，与图表本体（TV 成交量指标）保持同一口径。
 */
import BigNumber from "bignumber.js";

import { safeBNNullable, withThousands } from "@sigla/shared-kernel";

import { COMPACT_DASH, compactAmount } from "../../../../../platform/format/compactAmount";

/** 千位以上进 K/M/B 阶梯（对齐设计稿的 `1.29M`）。 */
const COMPACT_THRESHOLD = 1000;
/** 千位以下最多留几位小数——读数行是 10px 等宽的一格，位数要短。 */
const MAX_VOLUME_DECIMALS = 4;
/** 小到在 4 位小数下四舍五入成 0 时改用有效数字，免得把「有量」印成 `0`。 */
const DUST_VOLUME_SIG_FIGS = 3;

/**
 * bar 成交量 → 展示串。
 *
 * **不走 `market.formatSizeForDisplay`**：它按 `szDecimals` 补零（ETH 的 `12` 会印成
 * `12.0000`），而 `szDecimals=0` 的市场又会把 `0.5` 截成 `0`——两头都不适合这一格。
 * 这里改成「最多 4 位小数、不补零」，并对 dust 退到有效数字。
 */
export function formatReadoutVolume(value: string): string {
  // 缺失 / 非数值走 `safeBNNullable`：读数印 `—` 而不是把「没有数据」说成 0（safeBN 的空串→0 会）。
  const parsed = safeBNNullable(value);
  if (parsed === null || !parsed.isFinite()) return COMPACT_DASH;
  if (parsed.abs().gte(COMPACT_THRESHOLD)) return compactAmount(parsed);

  /* eslint-disable quote-format-gate/no-bare-rounding-mode -- bar 成交量是 base 数量（位数随量级退到有效数字），不是 quote 金额的定长 2dp */
  const rounded = parsed.decimalPlaces(MAX_VOLUME_DECIMALS, BigNumber.ROUND_HALF_UP);
  if (rounded.isZero() && !parsed.isZero()) {
    return withThousands(parsed.precision(DUST_VOLUME_SIG_FIGS, BigNumber.ROUND_HALF_UP).toFixed());
  }
  /* eslint-enable quote-format-gate/no-bare-rounding-mode -- 成交量段结束 */
  return withThousands(rounded.toFixed());
}
