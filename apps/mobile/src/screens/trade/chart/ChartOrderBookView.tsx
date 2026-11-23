// 行情详情屏 · 盘口面（perps / spot 共用一份，SIGLA-597）—— HL 服务端 grouped L2 经 projectOrderBook
// 投影（累计深度/spread 全在 domain 派生，View 只格式化 + 深度条宽度比）。纯展示：档位不可点，
// 但与 Trade 盘口共用分组状态；本屏无下单表单，去掉 draft-fill 交互。dust 安全用 formatSizeForDisplay。
//
// presentational：投影与状态面由 perps / spot 两个容器注入，本件不订阅行情。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { Numeric, OrderBookLevel, OrderBookProjection } from "@sigla/shared-kernel";

import { priceDirectionTone } from "../../../platform/format/signedTone";
import { toneClass } from "../../../ui";
import { OrderBookDepthBar } from "../OrderBookDepthBar";
import type { ChartMarketView } from "./chartMarket";

/** 盘口投影深度：两侧各取 8 档（照稿）。 */
export const CHART_ORDER_BOOK_DEPTH = 8;

/** 最新成交价的 tick 方向；口径同 perps / spot 两个 feed 的写侧派生。 */
export type ChartLastPriceDirection = "up" | "down" | "flat";

function BookRow({
  market,
  level,
  maxTotal,
  side,
  formatPrice,
}: {
  market: ChartMarketView;
  level: OrderBookLevel;
  maxTotal: BigNumber;
  side: "bid" | "ask";
  formatPrice: (value: Numeric) => string;
}) {
  const pxColor = toneClass(side === "bid" ? "long" : "short");
  return (
    <View className="relative flex-row items-center justify-between py-1">
      <OrderBookDepthBar
        maxTotal={maxTotal}
        side={side}
        testID={`chart-order-book-depth-${side}-${level.px}`}
        total={level.total}
      />
      <Text className={`text-label font-semibold tabular-nums ${pxColor}`}>
        {formatPrice(level.px)}
      </Text>
      <Text className="font-normal text-label tabular-nums text-muted-foreground">
        {market.formatSizeForDisplay(level.sz)}
      </Text>
    </View>
  );
}

export function ChartOrderBookView({
  market,
  book,
  placeholder,
  lastPx,
  direction,
  formatPrice,
}: {
  readonly market: ChartMarketView;
  /** `null` = 盘口尚不可渲染（loading / 空 / 失败），改印 placeholder。 */
  readonly book: OrderBookProjection | null;
  readonly placeholder: ReactNode;
  readonly lastPx: string | undefined;
  readonly direction: ChartLastPriceDirection;
  readonly formatPrice: (value: Numeric) => string;
}) {
  const { t } = useLingui();

  return (
    <View>
      {/* 表头只留两列名；档位聚合 chip 照稿挂在 tab 行（见各 grouping trigger） */}
      <View className="mb-1.5 flex-row justify-between px-0.5">
        <Text className="text-caption font-semibold text-text-3">{t`Price (USD)`}</Text>
        <Text className="text-caption font-semibold text-text-3">
          <Trans>Quantity ({market.baseLabel})</Trans>
        </Text>
      </View>

      {book === null ? (
        placeholder
      ) : (
        <>
          {/* asks：投影档反转（最优卖贴近中价行） */}
          {book.asks
            .slice()
            .reverse()
            .map((lvl) => (
              <BookRow
                key={`a${lvl.px}`}
                market={market}
                level={lvl}
                maxTotal={book.maxTotal}
                side="ask"
                formatPrice={formatPrice}
              />
            ))}

          {/* 当前价（last，按 tick 方向染色）+ 价差 */}
          <View className="my-[3px] flex-row items-baseline justify-between border-y border-hair py-[5px]">
            <Text
              className={`text-title font-bold tabular-nums ${toneClass(priceDirectionTone(direction))}`}
            >
              {lastPx === undefined ? "—" : formatPrice(lastPx)}
            </Text>
            <Text className="font-normal text-caption tabular-nums text-text-3">
              {book.spread === null ? (
                "—"
              ) : (
                <Trans>Spread {market.formatOfficialPriceFormatted(book.spread)}</Trans>
              )}
            </Text>
          </View>

          {/* bids：最优买在上 */}
          {book.bids.map((lvl) => (
            <BookRow
              key={`b${lvl.px}`}
              market={market}
              level={lvl}
              maxTotal={book.maxTotal}
              side="bid"
              formatPrice={formatPrice}
            />
          ))}
        </>
      )}
    </View>
  );
}
