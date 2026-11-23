// `hl.candles` / `hl.performance` 卡（SIGLA-1824，`hl__get_candles` / `hl__get_portfolio_performance`）：K 线走势（收盘价迷你线 +
// 区间涨跌 / 高低，点进交易页）与账户表现（区间盈亏 / 最大回撤 / 成交额，点进 Portfolio）。数字照抄 tool 结果的十进制串，
// 不在壳里重排精度；spot / testnet 带标签。**不含任何下单动作**。
import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { LineChart } from "lucide-react";

import type { HlCandlesCard, HlPerformanceCard } from "@sigla/trade-execution";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";
import { cn } from "@sigla/uikit";

import { tradeLink } from "@/platform/routing/appEntry";
import { closeSeriesPoints } from "@/platform/sparkline/sparkline";

import { threadCardKey } from "../threadCards";
import { CardBadge } from "./CardBadge";
import { signedFigure } from "./signedFigure";
import { tradableCoin } from "./tradableCoin";

const SPARKLINE = { width: 72, height: 24 } as const;
const ROW_CLASS = "bg-fill-2 flex items-center gap-3 rounded-container px-3 py-2.5";
const LINK_CLASS = cn(ROW_CLASS, "hover:bg-fill transition-colors");

function Row({
  title,
  detail,
  trailing,
}: {
  title: ReactNode;
  detail: ReactNode;
  trailing: ReactNode;
}) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="text-body flex items-center gap-1.5 leading-5 font-medium">{title}</span>
        <span className="text-muted-foreground text-label block truncate leading-4">{detail}</span>
      </span>
      {trailing}
    </>
  );
}

export function BotHlCandlesCard({ card }: { card: HlCandlesCard }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const target = tradableCoin(card.coin);
  const signed = card.periodChangePct === null ? null : signedFigure(card.periodChangePct, "%");
  const points = closeSeriesPoints(card.closes, SPARKLINE);
  const { periodHighPx: high, periodLowPx: low } = card;
  // 高低同源于区间摘要：要么都有、要么都没有（无 K 线）。
  const detail =
    high === null || low === null ? null : (
      <Trans>
        High {high} · Low {low}
      </Trans>
    );
  const body = (
    <Row
      title={
        <>
          <span className="truncate">{`${hlCardMarketLabel(card)} · ${card.interval}`}</span>
          {card.marketType === "spot" && <CardBadge>{t`Spot`}</CardBadge>}
          {card.network === "testnet" && <CardBadge>{t`Testnet`}</CardBadge>}
        </>
      }
      detail={detail}
      trailing={
        <>
          {points !== null && (
            <svg
              className={cn("shrink-0", signed?.className ?? "text-muted-foreground")}
              width={SPARKLINE.width}
              height={SPARKLINE.height}
              viewBox={`0 0 ${SPARKLINE.width} ${SPARKLINE.height}`}
              fill="none"
              aria-hidden="true"
            >
              <polyline
                points={points}
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          {signed !== null && (
            <span className={cn("text-body shrink-0 font-mono", signed.className)}>
              {signed.text}
            </span>
          )}
        </>
      }
    />
  );
  const testId = `bot-card-${threadCardKey(card)}`;
  return target === null ? (
    <div data-testid={testId} className={ROW_CLASS}>
      {body}
    </div>
  ) : (
    <Link {...tradeLink(locale, target)} data-testid={testId} className={LINK_CLASS}>
      {body}
    </Link>
  );
}

export function BotHlPerformanceCard({ card }: { card: HlPerformanceCard }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const rangeLabel = {
    day: t`24H`,
    week: t`7D`,
    month: t`30D`,
    allTime: t`All-time`,
  }[card.range];
  const pnl = signedFigure(
    card.pnlUsd,
    card.pnlChangePct === null ? " USD" : ` USD (${card.pnlChangePct}%)`,
  );
  const { accountValueUsd, maxDrawdownPct, volumeUsd } = card;
  return (
    <Link
      to="/$locale/portfolio"
      params={{ locale }}
      data-testid={`bot-card-${threadCardKey(card)}`}
      className={LINK_CLASS}
    >
      <LineChart className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      <Row
        title={
          <>
            <span className="truncate">{`${t`Portfolio performance`} · ${rangeLabel}`}</span>
            {card.network === "testnet" && <CardBadge>{t`Testnet`}</CardBadge>}
          </>
        }
        detail={
          <Trans>
            Value {accountValueUsd} USD · Max drawdown {maxDrawdownPct}% · Volume {volumeUsd} USD
          </Trans>
        }
        trailing={
          <span className={cn("text-body shrink-0 font-mono", pnl.className)}>{pnl.text}</span>
        }
      />
    </Link>
  );
}
