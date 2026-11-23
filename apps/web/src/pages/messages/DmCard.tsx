// 私信分享卡片（SIGLA-2145）：快照 + 「实时」入口。卡内数值全部来自发送那一刻的载荷，
// 不订阅任何行情——收件人看到的数字必须等于发送者拍下的那一张（ADR-0083：卡片不是金融权威）。
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowUpRight, Clock3 } from "lucide-react";

import {
  formatDateTime,
  formatOfficialQuote,
  formatPercent,
  formatSignedPercent,
  withThousands,
} from "@sigla/shared-kernel";
import type { DmCard, DmCardTarget } from "@sigla/social";
import { dmCardDerivedOf, dmCardTargetOf, isUnpublishedStrategyCard } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";

import { tradeLink } from "@/platform/routing/appEntry";

interface Row {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}

function appendPercent(value: string | null, decimals = 2): string | null {
  return value === null ? null : `${withThousands(formatPercent(value, decimals))}%`;
}

function signedPercent(value: string | null): string | null {
  return value === null ? null : `${withThousands(formatSignedPercent(value, 2))}%`;
}

/** 卡身行：不在这里做任何金融派生（派生看 `dmCardDerivedOf`）。 */
function useRows(card: DmCard): Row[] {
  const { t } = useLingui();
  const derived = dmCardDerivedOf(card);
  const p = card.payload;
  switch (p.kind) {
    case "position":
      return [
        { label: t`Market`, value: p.displayName },
        { label: t`Side`, value: p.isLong ? t`Long` : t`Short` },
        { label: t`Leverage`, value: `${String(p.leverage)}×` },
        ...(derived.roeSignedPct === null
          ? []
          : [
              {
                label: t`ROE`,
                value: `${withThousands(formatSignedPercent(derived.roeSignedPct, 1))}%`,
                mono: true,
              },
            ]),
        ...(p.entryPrice === null
          ? []
          : [
              {
                label: t({ message: "Entry", context: "position-entry-price" }),
                value: formatOfficialQuote(p.entryPrice),
                mono: true,
              },
            ]),
        ...(p.markPrice === null
          ? []
          : [{ label: t`Mark`, value: formatOfficialQuote(p.markPrice), mono: true }]),
      ];
    case "order":
      return [
        { label: t`Market`, value: p.displayName },
        { label: t`Side`, value: p.directionLabel },
        { label: t`Type`, value: p.orderType },
        {
          label: t`Size`,
          value: p.closesEntirePosition ? t`Close Position` : withThousands(p.size),
          mono: true,
        },
        ...(p.price === null
          ? []
          : [{ label: t`Price`, value: formatOfficialQuote(p.price), mono: true }]),
        ...(derived.notional === null
          ? []
          : [
              {
                label: t`Order value`,
                value: `${formatOfficialQuote(derived.notional)} USDC`,
                mono: true,
              },
            ]),
        ...(p.triggerPrice === null
          ? []
          : [
              {
                label: t({ message: "Trigger", context: "trigger-price" }),
                value: formatOfficialQuote(p.triggerPrice),
                mono: true,
              },
            ]),
      ];
    case "strategy":
      return [
        { label: t`Strategy`, value: p.title },
        { label: t`Version`, value: `v${String(p.versionNumber)}` },
        ...(p.authorName === null ? [] : [{ label: t`By`, value: p.authorName }]),
        ...(p.backtestReturnPct === null
          ? []
          : [
              {
                label: t`Backtest return`,
                value: signedPercent(p.backtestReturnPct) ?? "—",
                mono: true,
              },
            ]),
        ...(p.backtestMaxDrawdownPct === null
          ? []
          : [
              {
                label: t`Max drawdown`,
                value: appendPercent(p.backtestMaxDrawdownPct) ?? "—",
                mono: true,
              },
            ]),
        ...(p.backtestTrades === null
          ? []
          : [
              {
                label: t({ message: "Trades", context: "trade-count" }),
                value: withThousands(String(p.backtestTrades)),
                mono: true,
              },
            ]),
      ];
    case "bot_run":
      return [
        { label: t`Bot`, value: p.botName },
        { label: t`Run`, value: p.title },
        { label: t`Status`, value: p.status },
        ...(p.model === null ? [] : [{ label: t`Model`, value: p.model }]),
        ...(derived.totalTokens === null
          ? []
          : [{ label: t`Tokens`, value: withThousands(String(derived.totalTokens)), mono: true }]),
        ...(p.costUsd === null
          ? []
          : [
              {
                label: t`Est. cost`,
                value: `${withThousands(formatPercent(p.costUsd, 4))} USD`,
                mono: true,
              },
            ]),
      ];
    case "market":
      return [
        { label: t`Market`, value: p.displayName },
        { label: t`Mark`, value: formatOfficialQuote(p.markPrice), mono: true },
        { label: t`Oracle`, value: formatOfficialQuote(p.oraclePrice), mono: true },
        ...(p.change24hPct === null
          ? []
          : [{ label: t`24h change`, value: signedPercent(p.change24hPct) ?? "—", mono: true }]),
        ...(p.fundingRatePct === null
          ? []
          : [{ label: t`Funding`, value: appendPercent(p.fundingRatePct, 4) ?? "—", mono: true }]),
        ...(p.volume24hUsd === null
          ? []
          : [
              {
                label: t`24h volume`,
                value: `$${formatOfficialQuote(p.volume24hUsd)}`,
                mono: true,
              },
            ]),
        ...(p.openInterestUsd === null
          ? []
          : [
              {
                label: t`Open interest`,
                value: `$${formatOfficialQuote(p.openInterestUsd)}`,
                mono: true,
              },
            ]),
      ];
  }
}

function kindLabel(card: DmCard, t: ReturnType<typeof useLingui>["t"]): string {
  switch (card.payload.kind) {
    case "position":
      return t`Position`;
    case "order":
      return t`Order`;
    case "strategy":
      return t`Strategy`;
    case "bot_run":
      return t`Bot Run`;
    case "market":
      return t`Market`;
  }
}

/** 卡片的实时去向（web 路由）。策略暂落 Bot 首页：已发布策略详情页归 SIGLA-1928 的 UI 票。 */
function dmCardLiveLink(target: DmCardTarget, locale: string) {
  switch (target.kind) {
    case "trade":
      return tradeLink(locale, target.coin);
    case "bot_run":
      return { to: "/$locale/bot/$botId", params: { locale, botId: target.botId } } as const;
    case "strategy":
      return { to: "/$locale/bot", params: { locale } } as const;
  }
}

export function DmCard({ card }: { card: DmCard }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const rows = useRows(card);
  const live = dmCardLiveLink(dmCardTargetOf(card), locale);
  const unpublished = isUnpublishedStrategyCard(card);
  return (
    <div
      data-testid="dm-card"
      data-card-kind={card.payload.kind}
      className={cn(
        "rounded-container border-hair bg-fill-2 flex w-[min(100%,340px)] flex-col gap-2 border p-3",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-label text-muted-foreground font-semibold">{kindLabel(card, t)}</span>
        {unpublished && <Badge variant="outline">{t`Unpublished`}</Badge>}
      </div>
      <div className="flex flex-col gap-1">
        {rows.map((row) => (
          <div key={row.label} className="text-body flex items-baseline justify-between gap-3">
            <span className="text-muted-foreground text-label shrink-0">{row.label}</span>
            <span
              className={cn("min-w-0 truncate text-right", row.mono === true && "font-mono")}
              title={row.value}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>
      <div className="border-hair flex items-center justify-between gap-2 border-t pt-2">
        <span className="text-caption text-muted-foreground inline-flex items-center gap-1">
          <Clock3 aria-hidden="true" className="size-3" />
          {i18n._(
            msg({
              message: `Snapshot · ${formatDateTime(Date.parse(card.payload.snapshotAt), i18n.locale)}`,
            }),
          )}
        </span>
        {unpublished ? (
          <span className="text-caption text-muted-foreground">
            <Trans>No live page</Trans>
          </span>
        ) : (
          <Link
            {...live}
            data-testid="dm-card-live"
            className="text-caption text-primary inline-flex items-center gap-0.5 font-medium"
          >
            <Trans>View live</Trans>
            <ArrowUpRight aria-hidden="true" className="size-3" />
          </Link>
        )}
      </div>
      <p className="text-caption text-muted-foreground">
        <Trans>Snapshot, not live data.</Trans>
      </p>
    </div>
  );
}
