/**
 * MarketHeaderView —— 行情条顶部组件。
 *
 * 对齐 Hyperliquid 官方 UI：左侧切币入口（`switcher` slot，由 app 注入 SymbolSelector，
 * 因切币涉及路由 / 收藏 / 全市场列表属 app 导航关注点）+ 紧凑布局（≤1000px）大号 Last Price
 * （tick 绿/红着色），右侧 6 个统计 chip：标记 / 预言机 / 24h 变化 / 24h 成交量 /
 * 合约持仓量 / 资金费率 + 倒计时。宽屏按官方布局隐藏 Last Price。
 *
 * 数据：
 * - Last + 方向：`useLastPriceChange(coin)`（行情层 TradesFeed 写侧派生，叶子直订——
 *   只订两个标量，成交滚动但价格未变时不重渲）
 * - 其余 6 字段：`usePerpTicker`（内部订 `useAssetCtx`：HL webData2 推送 + REST 兜底）
 * - Funding 倒计时：HL 每小时整点结算，下一整点 = ceil(now / 1h) * 1h
 *   @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
 */
import type { JSX, ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { Share2 } from "lucide-react";

import {
  useActiveMarket,
  useHourlyFundingCountdown,
  useLastPriceChange,
  useMarkPriceFreshness,
  usePerpTicker,
  type PriceChange,
} from "@sigla/perps";
import { marketTickerCardFields } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { marketDmCardOf, shareDmCard } from "@sigla/social/shell";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { MarketStatCell } from "@sigla/widgets";

import { FreshnessMark } from "@/platform/realtime/FreshnessMark";

import { formatDailyChange, formatLastPrice, formatMarketHeaderStats } from "../marketHeaderFormat";
import { FundingStatValue } from "./FundingStatValue";
import { PerpMarketHeaderName } from "./PerpMarketHeaderName";

const DIRECTION_CLASS: Record<PriceChange, string> = {
  up: "text-long",
  down: "text-short",
  flat: "text-foreground",
};

export interface MarketHeaderViewProps {
  /** 切币入口（app 注入 SymbolSelector）；缺省时仅显示 displayName。 */
  readonly switcher?: ReactNode;
}

export function MarketHeaderView({ switcher }: MarketHeaderViewProps): JSX.Element {
  // market 可为 undefined（HL universe 未解析）：行情条**照常渲染**、值全 "—"。
  // 曾用 useActiveMarketOrThrow，把这一态定义成非法 → 面板全有或全无 → 只能靠整页
  // loading 遮罩兜，用户因此连看两次 loading。现与 spot / outcome 行情条口径一致。
  const market = useActiveMarket();
  const { t } = useLingui();
  // 标记价 / Oracle / 24h Change 同源 activeAssetCtx：该 channel 断流时这三格一起标陈旧（ADR-0324）。
  const ctxFreshness = useMarkPriceFreshness(market?.coin);
  // 读边界归一化：派生（dailyChange / oiUsd）归 Ticker entity，本组件只格式化
  const ticker = usePerpTicker(market?.coin, ACTIVE_MARKET_DATA_DEMAND);
  const { lastPx, direction } = useLastPriceChange(market?.coin, ACTIVE_MARKET_DATA_DEMAND);

  const lastPriceText =
    market === undefined || lastPx === undefined
      ? "—"
      : formatLastPrice(market, lastPx, ticker?.markPx);

  // HL 官方行情头以 Mark 计算 24h Change；大号 Last 仅展示最新成交，不参与涨跌。
  const change = formatDailyChange(market, ticker?.dailyChange, ticker?.markPx);
  const stats = formatMarketHeaderStats(market, ticker);

  // 每秒 re-render 触发 nextFundingTs 在整点切下一小时
  const { countdown } = useHourlyFundingCountdown(ACTIVE_MARKET_DATA_DEMAND);

  return (
    <header
      data-testid="market-header"
      className="trade-card text-label flex h-11 w-full max-w-full shrink-0 items-center gap-4 overflow-x-auto overflow-y-hidden px-2"
    >
      {switcher ?? (
        <PerpMarketHeaderName
          market={market}
          coin={market?.coin ?? null}
          className="text-title font-semibold"
        />
      )}

      <div className="mr-1 flex flex-col items-start justify-center min-[1001px]:hidden">
        <div
          data-testid="market-last-price"
          data-direction={direction}
          className={cn(
            "text-headline leading-none font-medium tabular-nums",
            DIRECTION_CLASS[direction],
          )}
        >
          {lastPriceText}
        </div>
      </div>

      <MarketStatCell
        testid="market-mark-price"
        label={t`Mark`}
        value={<FreshnessMark freshness={ctxFreshness}>{stats.mark}</FreshnessMark>}
        tooltip={t`Used for margining, computing unrealized PNL, liquidations, and triggering TP/SL orders`}
      />
      <MarketStatCell
        testid="market-oracle-price"
        label={t`Oracle`}
        value={<FreshnessMark freshness={ctxFreshness}>{stats.oracle}</FreshnessMark>}
        tooltip={t`The median of external prices reported by validators, used for computing funding rates`}
      />
      <MarketStatCell
        testid="market-24h-change"
        label={t`24h Change`}
        value={<FreshnessMark freshness={ctxFreshness}>{change.text}</FreshnessMark>}
        valueClassName={change.className}
      />
      <MarketStatCell testid="market-24h-volume" label={t`24h Volume`} value={stats.volume} />
      <MarketStatCell
        testid="market-open-interest"
        label={t`Open Interest`}
        value={stats.openInterestUsd}
        tooltip={t`Two sided-open interest: the sum of long and short positions on this contract.`}
      />
      <MarketStatCell
        testid="market-funding"
        label={t`Funding / Countdown`}
        value={<FundingStatValue fundingRate={ticker?.funding} countdownSeconds={countdown} />}
        tooltip={t`The hourly rate at which longs pay shorts (if negative, shorts pay longs). There are no fees associated with funding, which is a peer-to-peer transfer between users to push prices towards the spot price. See Docs for details.`}
      />
      {market !== undefined && ticker !== undefined && (
        <Button
          type="button"
          size="small"
          iconOnly
          variant="ghost"
          data-testid="market-share-dm"
          aria-label={t`Share market`}
          onClick={() => {
            const fields = marketTickerCardFields(ticker);
            if (fields === null) return;
            shareDmCard(
              marketDmCardOf({
                coin: market.coin,
                displayName: market.displayName,
                ...fields,
                now: new Date().toISOString(),
              }),
            );
          }}
        >
          <Share2 aria-hidden="true" />
        </Button>
      )}
    </header>
  );
}
