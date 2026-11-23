// `hl.orders` / `hl.fills` 卡（SIGLA-1823，`hl__get_orders` / `hl__get_trade_history`）：挂单 / 历史单 / 运行中 TWAP 与按币
// 复盘，逐行点进 web 交易页（spot 用 HL universe name `@N`）。数字照抄 tool 结果的十进制串，不在壳里重排精度；订单状态是 HL
// 原值（`open` 不显示）。**不含任何下单 / 撤单动作**。
import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { HlCardOrder, HlFillsCard, HlOrdersCard } from "@sigla/trade-execution";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";
import { cn } from "@sigla/uikit";

import { tradeLink } from "@/platform/routing/appEntry";

import { threadCardKey } from "../threadCards";
import { CardBadge } from "./CardBadge";
import { signedFigure } from "./signedFigure";
import { tradableCoin } from "./tradableCoin";

interface RowProps {
  readonly coin: string;
  readonly title: string;
  readonly badges: readonly string[];
  readonly detail: string;
  readonly trailing?: ReactNode;
  readonly testId: string;
}

function BotHlRow({ coin, title, badges, detail, trailing, testId }: RowProps) {
  const { locale } = useParams({ from: "/$locale" });
  const target = tradableCoin(coin);
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="text-body flex items-center gap-1.5 leading-5 font-medium">
          <span className="truncate">{title}</span>
          {badges.map((badge) => (
            <CardBadge key={badge}>{badge}</CardBadge>
          ))}
        </span>
        <span className="text-muted-foreground text-label block truncate leading-4">{detail}</span>
      </span>
      {trailing}
    </>
  );
  const className = "bg-fill-2 flex items-center gap-3 rounded-container px-3 py-2.5";
  return target === null ? (
    <div data-testid={testId} className={className}>
      {body}
    </div>
  ) : (
    <Link
      {...tradeLink(locale, target)}
      data-testid={testId}
      className={cn(className, "hover:bg-fill transition-colors")}
    >
      {body}
    </Link>
  );
}

function useBadges(network: HlOrdersCard["network"]) {
  const { t } = useLingui();
  return (marketType: HlCardOrder["marketType"]) =>
    [marketType === "spot" ? t`Spot` : null, network === "testnet" ? t`Testnet` : null].filter(
      (badge) => badge !== null,
    );
}

export function BotHlOrdersCard({ card }: { card: HlOrdersCard }) {
  const { t } = useLingui();
  const badgesOf = useBadges(card.network);
  const sideLabel = (side: HlCardOrder["side"]) => (side === "buy" ? t`Buy` : t`Sell`);
  const hidden = card.totalOrders - card.orders.length;
  if (card.orders.length === 0 && card.twaps.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5" data-testid={`bot-card-${threadCardKey(card)}`}>
      {card.twaps.map((twap) => (
        <BotHlRow
          key={`twap:${String(twap.twapId)}`}
          coin={twap.coin}
          title={`${hlCardMarketLabel(twap)} · ${t`TWAP`} · ${sideLabel(twap.side)}`}
          badges={badgesOf(twap.marketType)}
          detail={`${twap.executedSize} / ${twap.size} · ${String(twap.minutes)}m`}
          testId={`bot-card-hl.orders-twap:${String(twap.twapId)}`}
        />
      ))}
      {card.orders.map((order) => (
        <BotHlRow
          key={order.oid}
          coin={order.coin}
          title={`${hlCardMarketLabel(order)} · ${sideLabel(order.side)} · ${order.orderType}`}
          badges={badgesOf(order.marketType)}
          detail={[`${order.size} @ ${order.px}`, order.status === "open" ? null : order.status]
            .filter((part) => part !== null)
            .join(" · ")}
          testId={`bot-card-hl.orders-row:${String(order.oid)}`}
        />
      ))}
      {hidden > 0 && (
        <span className="text-muted-foreground text-label px-3 leading-4">
          <Trans>{hidden} more</Trans>
        </span>
      )}
    </div>
  );
}

export function BotHlFillsCard({ card }: { card: HlFillsCard }) {
  const { t } = useLingui();
  const badgesOf = useBadges(card.network);
  if (card.perp.length === 0 && card.spot.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5" data-testid={`bot-card-${threadCardKey(card)}`}>
      {card.perp.map((row) => {
        const pnl = signedFigure(row.netPnlUsd, " USD");
        return (
          <BotHlRow
            key={`perp:${row.coin}`}
            coin={row.coin}
            title={row.coin}
            badges={badgesOf("perp")}
            detail={`${t`Volume`} ${row.volumeUsd} USD`}
            trailing={
              <span className={cn("text-body shrink-0 font-mono", pnl.className)}>{pnl.text}</span>
            }
            testId={`bot-card-hl.fills-perp:${row.coin}`}
          />
        );
      })}
      {card.spot.map((row) => (
        <BotHlRow
          key={`spot:${row.coin}`}
          coin={row.coin}
          title={hlCardMarketLabel(row)}
          badges={badgesOf("spot")}
          detail={`${t`Volume`} ${row.volume}${row.quote === null ? "" : ` ${row.quote}`}`}
          testId={`bot-card-hl.fills-spot:${row.coin}`}
        />
      ))}
    </div>
  );
}
