// K 线 OHLC 读数行（SIGLA-545）—— 周期条与图表之间的一行只读读数，对照设计稿
// screen-chart.jsx「OHLC readout」：`O H L C` 四格按该 bar 涨跌统一染色（`c >= o`），
// 标签走三级文字色，右端 `Vol` 独立一格（marginLeft:auto）。
// 纯展示：显示哪一根由 `chartReadoutController` 决定（crosshair 跟随 / 松手回落最新）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { safeBN, type Candle } from "@sigla/shared-kernel";

import { COMPACT_DASH } from "../../../../../platform/format/compactAmount";
import { toneClass } from "../../../../../ui";
import type { ChartMarketView } from "../../chartMarket";
import { formatReadoutVolume } from "./chartReadoutFormat";

interface ChartOhlcReadoutProps {
  readonly market: ChartMarketView;
  /** `undefined` = 尚无 bar（未就绪 / 零 bar / 十字线落在缓存之外）；四格印 `—`，不崩、不臆造。 */
  readonly candle: Candle | undefined;
}

export function ChartOhlcReadout({ market, candle }: ChartOhlcReadoutProps) {
  const { t } = useLingui();
  // 涨跌以收盘价对开盘价判定（设计稿 `view.c >= view.o`）；无 bar 时不染色。
  const isUp = candle === undefined ? undefined : safeBN(candle.c).gte(safeBN(candle.o));
  const valueClass = toneClass(isUp === undefined ? "neutral" : isUp ? "long" : "short");
  // 四格共用**一份**按该 bar 收盘价算出的展示精度：逐格各算会让同一根 bar 印出
  // `H 105` 挨着 `L 104.4` 这种参差；只读价格按官方展示口径四舍五入（同持仓价格列）。
  const formatPrice = market.createOfficialPriceFormatterForDisplay(candle?.c);

  const prices = [
    { key: "o", label: t({ message: "O", context: "chart-ohlc" }), value: candle?.o },
    { key: "h", label: t({ message: "H", context: "chart-ohlc" }), value: candle?.h },
    { key: "l", label: t({ message: "L", context: "chart-ohlc" }), value: candle?.l },
    { key: "c", label: t({ message: "C", context: "chart-ohlc" }), value: candle?.c },
  ];

  return (
    <View testID="chart-ohlc-readout" className="flex-row items-center gap-3 px-gutter pb-1.5 pt-1">
      {prices.map((cell) => (
        <Text key={cell.key} numberOfLines={1} className="text-caption text-text-3">
          {cell.label}{" "}
          <Text testID={`chart-ohlc-${cell.key}`} className={`tabular-nums ${valueClass}`}>
            {cell.value === undefined ? COMPACT_DASH : formatPrice(cell.value)}
          </Text>
        </Text>
      ))}
      <Text numberOfLines={1} className="ml-auto text-caption text-text-3">
        {t({ message: "Vol", context: "chart-ohlc" })}{" "}
        <Text testID="chart-ohlc-volume" className="tabular-nums text-muted-foreground">
          {candle === undefined ? COMPACT_DASH : formatReadoutVolume(candle.v)}
        </Text>
      </Text>
    </View>
  );
}
