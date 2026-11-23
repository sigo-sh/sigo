/**
 * MobileMarketHeaderView —— 移动端两段式行情条（对齐 Hyperliquid 移动端）。
 *
 * 收起态（默认）：切币块（SymbolSelectorTrigger：币名+杠杆+切币 chevron）+ 大号最新价
 * （tick 绿/红着色）+ 24h 涨跌 `+abs / +pct%` + 右侧独立展开 chevron。
 * 展开态：主行下方 in-flow 撑开 2×2 stat 网格（Mark/Oracle 合并 · 24h Volume ·
 * Open Interest · Funding/Countdown），把下方图表自然顶下去。
 *
 * 与桌面 `MarketHeaderView` 刻意分立（移动端独有收/展交互 + 无 hover tooltip），
 * 数据派生全部复用同一批 perps hooks / Ticker entity，仅「摆放 + 收展状态」是新的。
 * @see MarketHeaderView 桌面横排版；funding 倒计时口径见其文件头注释。
 */
import { useState, type JSX, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  useActiveMarket,
  useHourlyFundingCountdown,
  useLastPriceChange,
  usePerpTicker,
  type PriceChange,
} from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { AnimatePresence, m, motionDuration, motionEasing } from "@sigla/uikit/motion";
import { Button } from "@sigla/uikit/ui/button";

import { formatDailyChange, formatLastPrice, formatMarketHeaderStats } from "../marketHeaderFormat";
import { FundingStatValue } from "./FundingStatValue";

const DIRECTION_CLASS: Record<PriceChange, string> = {
  up: "text-long",
  down: "text-short",
  flat: "text-foreground",
};

export function MobileMarketHeaderView({
  switcher,
}: {
  readonly switcher: ReactNode;
}): JSX.Element {
  // compact 首帧与切 kind 过渡必须成形；market 未解析时沿用桌面行情头的 "—" chrome。
  const market = useActiveMarket();
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);

  const ticker = usePerpTicker(market?.coin, ACTIVE_MARKET_DATA_DEMAND);
  const { lastPx, direction } = useLastPriceChange(market?.coin, ACTIVE_MARKET_DATA_DEMAND);

  const lastPriceText =
    market === undefined || lastPx === undefined
      ? "—"
      : formatLastPrice(market, lastPx, ticker?.markPx);
  // 口径同桌面：24h Change 基于 Mark，不跟随 Last Trade 抖动。
  const change = formatDailyChange(market, ticker?.dailyChange, ticker?.markPx);

  const stats = formatMarketHeaderStats(market, ticker);

  // 每秒 re-render 触发 nextFundingTs 在整点切下一小时（口径同桌面 MarketHeaderView）
  const { countdown } = useHourlyFundingCountdown(ACTIVE_MARKET_DATA_DEMAND);

  return (
    <header data-testid="mobile-market-header" className="trade-card w-full shrink-0">
      <div className="flex h-[64px] w-full items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2">
          {switcher}
          <div className="flex min-w-0 flex-col items-start justify-center gap-0.5">
            <span
              data-testid="market-last-price"
              data-direction={direction}
              className={cn(
                "text-headline leading-none font-medium tabular-nums",
                DIRECTION_CLASS[direction],
              )}
            >
              {lastPriceText}
            </span>
            <span
              data-testid="market-24h-change"
              className={cn("text-label leading-none tabular-nums", change.className)}
            >
              {change.text}
            </span>
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="regular"
          iconOnly
          data-testid="mobile-market-header-toggle"
          aria-expanded={expanded}
          aria-label={expanded ? t`Hide market details` : t`Show market details`}
          onClick={() => {
            setExpanded((prev) => !prev);
          }}
          className="shrink-0"
        >
          <span className={cn("transition-transform", expanded && "rotate-180")}>
            <svg
              className="size-3.5"
              viewBox="0 0 10 10"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2 3.5l3 3 3-3" />
            </svg>
          </span>
        </Button>
      </div>

      {/* 展开/收起动画（ADR-0022，全站 motion 基建）：scaleY + opacity 只触发合成，
          exit 在卸载前播完 → 两向都有动画。reduced-motion 由根 MotionConfig 接管，
          无障碍下自动降级为瞬时。 */}
      <AnimatePresence initial={false}>
        {expanded && (
          <m.div
            key="details"
            initial={{ opacity: 0, scaleY: 0 }}
            animate={{ opacity: 1, scaleY: 1 }}
            exit={{ opacity: 0, scaleY: 0 }}
            transition={{ duration: motionDuration.base, ease: motionEasing.enter }}
            style={{ overflow: "hidden", transformOrigin: "top" }}
          >
            <div
              data-testid="mobile-market-header-details"
              className="grid grid-cols-2 gap-x-4 gap-y-3 px-3 pt-1 pb-3"
            >
              <MobileStatCell
                testid="market-mark-oracle"
                label={t`Mark / Oracle`}
                value={`${stats.mark} / ${stats.oracle}`}
              />
              <MobileStatCell
                testid="market-24h-volume"
                label={t`24h Volume`}
                value={stats.volume}
              />
              <MobileStatCell
                testid="market-open-interest"
                label={t`Open Interest`}
                value={stats.openInterestUsd}
              />
              <MobileStatCell
                testid="market-funding"
                label={t`Funding / Countdown`}
                value={
                  <FundingStatValue fundingRate={ticker?.funding} countdownSeconds={countdown} />
                }
              />
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </header>
  );
}

interface MobileStatCellProps {
  readonly label: string;
  readonly value: ReactNode;
  readonly testid: string;
}

function MobileStatCell({ label, value, testid }: MobileStatCellProps): JSX.Element {
  return (
    <div className="flex flex-col items-start justify-center gap-1" data-testid={testid}>
      <span className="text-muted-foreground text-label leading-none">{label}</span>
      <span
        className="text-foreground text-body-lg leading-none tabular-nums"
        data-testid={`${testid}-value`}
      >
        {value}
      </span>
    </div>
  );
}
