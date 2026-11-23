// `hl.account` 卡（SIGLA-1821，`hl__get_account`）：账户摘要（权益 / 可提 / 未实现盈亏）+ 逐仓位行（点进交易页）。
// 数字照抄 tool 结果的十进制串，不在壳里重排精度；testnet 结果带标签，免得把测试网余额当真钱。**不含任何下单动作**。
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Wallet } from "lucide-react";

import type { HlAccountCard, HlAccountCardPosition } from "@sigla/trade-execution";
import { cn } from "@sigla/uikit";

import { tradeLink } from "@/platform/routing/appEntry";

import { threadCardKey } from "../threadCards";
import { signedFigure } from "./signedFigure";
import { tradableCoin } from "./tradableCoin";

/** 一行仓位：未实现盈亏 / ROE 读不到时不显示数值（不补值）。 */
function BotHlPositionRow({ position }: { position: HlAccountCardPosition }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const target = tradableCoin(position.coin);
  const { size } = position;
  const signed =
    position.unrealizedPnlUsd === null
      ? null
      : signedFigure(
          position.unrealizedPnlUsd,
          position.roePct === null ? " USD" : ` USD (${position.roePct}%)`,
        );
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="text-body block truncate leading-5 font-medium">
          {`${position.coin} · ${position.side === "long" ? t`Long` : t`Short`}`}
        </span>
        <span className="text-muted-foreground text-label block truncate leading-4">
          <Trans>Size {size}</Trans>
        </span>
      </span>
      {signed !== null && (
        <span className={cn("text-body shrink-0 font-mono", signed.className)}>{signed.text}</span>
      )}
    </>
  );
  const className = "bg-fill-2 flex items-center gap-3 rounded-container px-3 py-2.5";
  const testId = `bot-card-hl.account-position:${position.coin}`;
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

export function BotHlAccountCard({ card }: { card: HlAccountCard }) {
  const { t } = useLingui();
  const { withdrawableUsd } = card;
  const equity = card.equityUsd ?? "—";
  const pnl = card.unrealizedPnlUsd === null ? null : signedFigure(card.unrealizedPnlUsd, " USD");
  return (
    <div className="flex flex-col gap-1.5" data-testid={`bot-card-${threadCardKey(card)}`}>
      <div className="bg-fill-2 rounded-container flex items-center gap-3 px-3 py-2.5">
        <Wallet className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="text-body flex items-center gap-1.5 leading-5 font-medium">
            <span className="truncate">{t`Hyperliquid account`}</span>
            {card.network === "testnet" && (
              <span className="text-muted-foreground border-border rounded-control text-label shrink-0 border px-1 leading-4">
                {t`Testnet`}
              </span>
            )}
          </span>
          <span className="text-muted-foreground text-label block truncate leading-4">
            <Trans>
              Equity {equity} USD · Withdrawable {withdrawableUsd} USD
            </Trans>
          </span>
        </span>
        {pnl !== null && (
          <span className={cn("text-body shrink-0 font-mono", pnl.className)}>{pnl.text}</span>
        )}
      </div>
      {card.positions.map((position) => (
        <BotHlPositionRow key={position.coin} position={position} />
      ))}
    </div>
  );
}
