// 个人主页右栏「交易表现」（SIGLA-2089，ADR-0247）：账户总值 + 24H、PnL 曲线、四项表现、未平仓 / 已平仓。
// 数据按地址直读 HL；与 Account 页同读模型（`useAccountSummarySource` / `useProfileTradingActivity`），
// 这里只格式化 + 着色。他人未公开由 `PublicUserPage` 放占位，不会渲染本区（也就不会读 HL）。
import { useState, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import {
  useAccountSummarySource,
  useProfileTradingActivity,
  type PortfolioRangeKey,
} from "@sigla/portfolio";
import { hasNoTrades, PORTFOLIO_RANGE_OPTIONS, rangeSummaryOf } from "@sigla/portfolio/shell";
import { ACTIVE_MARKET_DATA_DEMAND, safeBN, type Address } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { formatCompactUsd } from "@/platform/format/amountFormat";

import { pct, signedPct, signedUsd, toneClassName, toneOf, usd } from "./profileFormat";
import { ProfilePnlChart } from "./ProfilePnlChart";
import { ProfilePositions } from "./ProfilePositions";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function ProfileTrading({
  address,
  isSelf,
  onChatWithBot,
  onlyYou,
  emptyVariant = "user",
}: {
  readonly address: Address;
  readonly isSelf: boolean;
  /** 本人无交易时的「和 Bot 聊开第一笔」。 */
  readonly onChatWithBot: () => void;
  /** 本人未公开：账户总值旁标「仅你可见」。 */
  readonly onlyYou: boolean;
  /** 空态对象：Sigla 用户 / 匿名地址（匿名页文案点名「This address」）。 */
  readonly emptyVariant?: "user" | "address";
}) {
  const { defaultRange } = PORTFOLIO_RANGE_OPTIONS;
  const { read } = useAccountSummarySource(address, DEMAND);
  const activity = useProfileTradingActivity(address, DEMAND);
  const [rangeKey, setRangeKey] = useState<PortfolioRangeKey>(defaultRange);
  const noTrades = hasNoTrades(activity);
  const snapshot = read.kind === "ready" || read.kind === "degraded" ? read.snapshot : undefined;
  const history = snapshot?.history;
  const readyHistory = history?.status === "ready" ? history.value : undefined;
  const dayChange = rangeSummaryOf(readyHistory, "24H");
  const monthly = rangeSummaryOf(readyHistory, "30D");

  if (read.kind === "error" || read.kind === "unavailable") {
    return (
      <div data-testid="profile-trading-unavailable" className="flex flex-col items-start gap-3">
        <p className="text-body text-muted-foreground">
          <Trans>Trading stats are unavailable right now.</Trans>
        </p>
        {read.kind === "error" && (
          <Button variant="secondary" size="small" onClick={read.retry}>
            <Trans>Retry</Trans>
          </Button>
        )}
      </div>
    );
  }

  if (noTrades)
    return (
      <EmptyTrades isSelf={isSelf} emptyVariant={emptyVariant} onChatWithBot={onChatWithBot} />
    );

  const balances = snapshot?.balances;
  const change = dayChange ? safeBN(dayChange.pnlChangeUsdc) : undefined;
  const changePct =
    dayChange?.pnlChangePct !== undefined ? safeBN(dayChange.pnlChangePct) : undefined;
  const loading = read.kind === "loading" || balances?.status === "loading";

  return (
    <div className="flex flex-col gap-5" data-testid="profile-trading">
      <div className="flex flex-col gap-1">
        <div className="text-label text-muted-foreground flex items-center gap-2">
          <Trans>Account Value</Trans>
          {onlyYou && (
            <span
              data-testid="profile-only-you"
              className="bg-fill-2 flex h-5 items-center rounded-full px-2"
            >
              <Trans>Only you · not public</Trans>
            </span>
          )}
        </div>
        {loading ? (
          <Skeleton data-testid="profile-value-loading" className="h-10 w-48" />
        ) : (
          <span data-testid="profile-account-value" className="text-display font-bold tabular-nums">
            {balances?.status === "ready" ? (
              usd(balances.value.totalEquityUsdc)
            ) : (
              <Trans>Unavailable</Trans>
            )}
          </span>
        )}
        {change !== undefined && (
          <span
            data-testid="profile-day-change"
            className={cn("text-body tabular-nums", toneClassName(toneOf(change)))}
          >
            {changePct === undefined
              ? signedUsd(change)
              : `${signedUsd(change)} (${signedPct(changePct)})`}{" "}
            <span className="text-muted-foreground">
              <Trans>24H</Trans>
            </span>
          </span>
        )}
      </div>
      <ProfilePnlChart history={history} rangeKey={rangeKey} onRangeChange={setRangeKey} />
      <div className="grid grid-cols-4 gap-3" data-testid="profile-stats">
        <Stat
          label={<Trans>PnL 30D</Trans>}
          value={monthly ? signedUsd(safeBN(monthly.pnlChangeUsdc)) : "--"}
          tone={monthly ? toneOf(safeBN(monthly.pnlChangeUsdc)) : undefined}
        />
        <Stat
          label={<Trans>Volume 30D</Trans>}
          value={monthly ? formatCompactUsd(safeBN(monthly.volumeUsdc)) : "--"}
        />
        <Stat
          label={<Trans>Max Drawdown</Trans>}
          value={monthly ? pct(safeBN(monthly.maxDrawdownPct)) : "--"}
        />
        <Stat
          label={<Trans>Trades 30D</Trans>}
          value={activity.trades30d === undefined ? "--" : String(activity.trades30d)}
        />
      </div>
      <ProfilePositions activity={activity} />
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  readonly label: ReactNode;
  readonly value: string;
  readonly tone?: "up" | "down" | undefined;
}) {
  return (
    <div className="bg-fill rounded-container flex flex-col gap-1 px-3.5 py-3">
      <span className="text-label text-muted-foreground">{label}</span>
      <span
        className={cn(
          "text-headline font-semibold tabular-nums",
          tone !== undefined && toneClassName(tone),
        )}
      >
        {value}
      </span>
    </div>
  );
}

function EmptyTrades({
  isSelf,
  emptyVariant,
  onChatWithBot,
}: {
  readonly isSelf: boolean;
  readonly emptyVariant: "user" | "address";
  readonly onChatWithBot: () => void;
}) {
  return (
    <div
      data-testid="profile-trading-empty"
      className="bg-fill rounded-container flex flex-col items-center gap-2.5 px-6 py-10 text-center"
    >
      <span className="text-headline font-semibold">
        <Trans>No trades yet</Trans>
      </span>
      {isSelf ? (
        <>
          <span className="text-body text-muted-foreground">
            <Trans>
              Tell your Bot what you want to trade. It sets up the order and you confirm.
            </Trans>
          </span>
          <Button data-testid="profile-chat-with-bot" className="mt-1.5" onClick={onChatWithBot}>
            <Trans>Chat with Bot to start</Trans>
          </Button>
        </>
      ) : (
        <span className="text-body text-muted-foreground">
          {emptyVariant === "address" ? (
            <Trans>This address hasn’t traded on Hyperliquid yet.</Trans>
          ) : (
            <Trans>Hasn’t traded on Hyperliquid yet.</Trans>
          )}
        </span>
      )}
    </div>
  );
}
