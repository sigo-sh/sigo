// 部署页主列顶部（SIGLA-1882，稿 `web-deployment`）：暂停 / 停止时的状态横幅（一句发生了什么 + ⓘ 细节 + 去处），实盘仓位偏差时换成
// 偏差卡——并排「策略记录」与「交易所上」的方向与数量（取最近一条 `position_drift`，有符号数量），按实际仓位继续只在手机上做，
// 停止这里也能做。交易所上的开仓价不在事件里（D7），表里只列方向与数量。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { AlertOctagon, AlertTriangle, Smartphone, Square } from "lucide-react";

import { safeBN, withThousands } from "@sigla/shared-kernel";
import type { Deployment, DeploymentEvent } from "@sigla/strategy";
import { latestEvent, signedPositionOf } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { tradeLink } from "@/platform/routing/appEntry";
import { InfoTip } from "@/platform/strategy/StrategyBadges";

import type { BannerTone, StatusBanner } from "./deploymentCopy";

const TONE_BOX: Readonly<Record<BannerTone, string>> = {
  warning: "bg-warning/10 ring-warning/30",
  destructive: "bg-destructive/10 ring-destructive/30",
  muted: "bg-fill-3 ring-border",
};

const TONE_TEXT: Readonly<Record<BannerTone, string>> = {
  warning: "text-warning",
  destructive: "text-destructive",
  muted: "text-foreground",
};

const LINK_CLASS = "text-info hover:underline";

export function StatusBannerCard({
  banner,
  coin,
  onSeeErrors,
}: {
  readonly banner: StatusBanner;
  readonly coin: string;
  readonly onSeeErrors: () => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const Icon =
    banner.tone === "destructive" ? AlertOctagon : banner.tone === "muted" ? Square : AlertTriangle;
  return (
    <div
      role="status"
      data-testid="deployment-banner"
      className={cn(
        "rounded-container flex items-start gap-3 px-4 py-3 ring-1 ring-inset",
        TONE_BOX[banner.tone],
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", TONE_TEXT[banner.tone])} aria-hidden="true" />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-1.5">
          <span className={cn("text-body font-medium", TONE_TEXT[banner.tone])}>
            {banner.title}
          </span>
          {banner.tips.length === 0 ? null : (
            <InfoTip label={t`Status details`} title={t`Details`} points={banner.tips} />
          )}
        </span>
        {banner.body === null ? null : (
          <span className="text-muted-foreground text-label">{banner.body}</span>
        )}
        {banner.links.length === 0 ? null : (
          <span className="text-label flex flex-wrap items-center gap-3">
            {banner.links.map((link) =>
              link === "events" ? (
                <Button
                  key={link}
                  variant="link"
                  size="small"
                  className="text-info h-auto p-0"
                  onClick={onSeeErrors}
                  data-testid="deployment-banner-see-errors"
                >
                  {t`See errors`}
                </Button>
              ) : link === "trade" ? (
                <Link key={link} {...tradeLink(locale, coin)} className={LINK_CLASS}>
                  {t`Go to Trade`}
                </Link>
              ) : (
                <Link
                  key={link}
                  to="/$locale/bot/settings"
                  params={{ locale }}
                  className={LINK_CLASS}
                >
                  {t`Bot settings`}
                </Link>
              ),
            )}
          </span>
        )}
      </span>
    </div>
  );
}

export function DriftSection({
  deployment,
  events,
  onStop,
}: {
  readonly deployment: Deployment;
  readonly events: readonly DeploymentEvent[];
  readonly onStop: () => void;
}) {
  const { t, i18n } = useLingui();
  const { coin } = deployment.config;
  const drift = latestEvent(events, "position_drift");
  const sideLabel = (direction: "long" | "short" | null) =>
    direction === null ? t`No position` : direction === "long" ? t`Long` : t`Short`;
  const recorded = signedPositionOf(drift === null ? null : drift.expected);
  const actual = signedPositionOf(drift === null ? null : drift.actual);
  const rows =
    recorded === null || actual === null
      ? []
      : [
          {
            key: t`Side`,
            recorded: sideLabel(recorded.direction),
            actual: sideLabel(actual.direction),
            differs: recorded.direction !== actual.direction,
          },
          {
            key: t`Size`,
            recorded: `${withThousands(recorded.size)} ${coin}`,
            actual: `${withThousands(actual.size)} ${coin}`,
            differs: !safeBN(recorded.size).eq(actual.size),
          },
        ];
  return (
    <section
      role="status"
      aria-labelledby="deployment-drift-title"
      data-testid="deployment-drift"
      className="rounded-container ring-warning/30 bg-warning/10 flex flex-col gap-3 px-4 py-3 ring-1 ring-inset"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 flex-col gap-1">
          <span id="deployment-drift-title" className="text-warning text-body font-medium">
            {t`Paused: position changed outside the strategy`}
          </span>
          <span className="text-muted-foreground text-label">
            {i18n._(
              msg({
                message: `Your ${ph({ coin })} position on Hyperliquid no longer matches this deployment.`,
              }),
            )}
          </span>
        </span>
      </div>
      {rows.length === 0 ? null : (
        <div
          role="table"
          aria-label={t`Recorded by strategy and on exchange`}
          className="bg-card rounded-control ring-border ml-7 ring-1 ring-inset"
        >
          <div
            role="row"
            className="text-muted-foreground text-caption grid grid-cols-[96px_minmax(0,1fr)_minmax(0,1fr)] gap-3 px-3 py-1.5"
          >
            <span role="columnheader">
              <span className="sr-only">{t`Position`}</span>
            </span>
            <span role="columnheader">{t`Recorded by strategy`}</span>
            <span role="columnheader">{t`On exchange`}</span>
          </div>
          {rows.map((row) => (
            <div
              key={row.key}
              role="row"
              className="border-hair text-body grid grid-cols-[96px_minmax(0,1fr)_minmax(0,1fr)] gap-3 border-t px-3 py-1.5"
            >
              <span role="rowheader" className="text-muted-foreground text-label">
                {row.key}
              </span>
              <span role="cell">{row.recorded}</span>
              <span role="cell" className={cn(row.differs && "text-warning font-medium")}>
                {row.actual}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="ml-7 flex items-center gap-3">
        <Smartphone className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-body">{t`Choose how to continue on your phone`}</span>
          <span className="text-muted-foreground text-label">{t`Continue with the exchange position, or stop. Stop works here too.`}</span>
        </span>
        <Button
          variant="outline"
          className="text-destructive hover:text-destructive"
          onClick={onStop}
          data-testid="deployment-drift-stop"
        >
          {t`Stop deployment`}
        </Button>
      </div>
    </section>
  );
}
