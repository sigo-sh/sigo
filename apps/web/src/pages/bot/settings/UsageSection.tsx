// 设置页「Usage」区（SIGLA-1815，稿 `web-bot-settings` · access）：按模型接入方式分叉（SIGLA-1948，ADR-0239 §3）——
// 托管 = 每日额度卡（SIGLA-1947，含新人加赠到期）+ 近 7 日每日额度已用比例柱，不出现 token、美元数、provider、模型名；
// 自带 key = 近 7 个 UTC 日的 token 柱 + 合计约花费（花费走 `safeBN` → 镜像门，token 与柱高同样全程 BigNumber，见 `usageFormat`）。
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useBotModelAccess,
  useBotUsage,
  type BotOwnerSession,
  type ModelUsageView,
} from "@sigla/bot";
import { hostedUsageHistory } from "@sigla/bot/shell";
import { safeBN, type MarketDataDemand } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { ComputerUsageRow } from "./ComputerUsageRow";
import { HostedUsageLimit } from "./HostedUsageLimit";
import { SettingsSection } from "./SettingsSection";
import { formatEstimatedUsd, formatTokensCompact, usageBars } from "./usageFormat";

/** UTC 日 → 当天正午的时间戳；柱标签按 UTC 取星期，与服务端分日同口径。 */
function dayMs(day: string): number {
  return Date.parse(`${day}T12:00:00.000Z`);
}

export function UsageSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const access = useBotModelAccess(session, demand);
  if (access.isError) return <UsageError onRetry={() => void access.refetch()} />;
  if (access.data === undefined)
    return (
      <SettingsSection title={t`Usage`} testId="bot-settings-usage">
        <Skeleton className="h-28 w-full" />
      </SettingsSection>
    );
  return access.data.mode === "hosted" ? (
    <HostedUsage usage={access.data.usage} />
  ) : (
    <OwnKeyUsage session={session} demand={demand} accessUsage={access.data.usage} />
  );
}

function UsageError({ onRetry }: { readonly onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <SettingsSection title={t`Usage`} testId="bot-settings-usage">
      <div className="text-body-lg flex items-center justify-between gap-3" role="alert">
        <span className="text-muted-foreground">
          {t`Couldn’t load usage. Check your connection and try again.`}
        </span>
        <Button variant="secondary" onClick={onRetry}>
          {t`Retry`}
        </Button>
      </div>
    </SettingsSection>
  );
}

/** 托管：每日额度卡 + 每天用掉每日额度的比例（满格 = 100%）。 */
function HostedUsage({ usage }: { readonly usage: ModelUsageView }) {
  const { t, i18n } = useLingui();
  const days = hostedUsageHistory(usage.history);
  return (
    <SettingsSection
      title={t`Usage`}
      testId="bot-settings-usage"
      lead={<HostedUsageLimit usage={usage} />}
      aside={t`Last 7 days · share of each day’s allowance`}
    >
      <div
        role="img"
        aria-label={t`Share of daily allowance used, last 7 days`}
        className="flex h-28 items-end gap-2"
      >
        {days.map((day) => (
          <div
            key={day.day}
            data-testid={`bot-usage-share-${day.day}`}
            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
          >
            <span className="text-muted-foreground text-caption">{`${day.usedPercent}%`}</span>
            {/* 柱区单独占满剩余高度，100% 也不会把标签挤出去 */}
            <span className="flex min-h-0 w-full flex-1 items-end">
              <span
                className={
                  day.today
                    ? "bg-foreground rounded-control w-full"
                    : "bg-muted-foreground/60 rounded-control w-full"
                }
                style={{ height: `${day.usedPercent}%` }}
              />
            </span>
            <span className="text-muted-foreground text-caption">
              {day.today
                ? t({ message: "Today", context: "bot-usage-day" })
                : i18n.date(new Date(dayMs(day.day)), { weekday: "short", timeZone: "UTC" })}
            </span>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-label">
        {t`How much of each day’s allowance your bots used.`}
      </p>
      <ComputerUsageRow mode="hosted" usage={usage} />
    </SettingsSection>
  );
}

function OwnKeyUsage({
  session,
  demand,
  accessUsage,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
  /** 平台额度用量：BYOK 下只有云电脑扣它（云电脑用量行）。 */
  readonly accessUsage: ModelUsageView;
}) {
  const { t, i18n } = useLingui();
  const query = useBotUsage(session, demand);
  const usage = query.data;

  if (query.isError) return <UsageError onRetry={() => void query.refetch()} />;
  if (usage === undefined)
    return (
      <SettingsSection title={t`Usage`} testId="bot-settings-usage">
        <Skeleton className="h-28 w-full" />
      </SettingsSection>
    );

  const bars = usageBars(usage.buckets, usage.to);
  const tokens = formatTokensCompact(
    safeBN(usage.totals.inputTokens).plus(usage.totals.outputTokens),
  );
  const cost = formatEstimatedUsd(safeBN(usage.totals.costEstimateUsd));
  // 订阅套餐占的额度单独说，不并进约花费（ADR-0287 §8）
  const plan =
    usage.totals.planRuns > 0 ? formatEstimatedUsd(safeBN(usage.totals.planAllowanceUsd)) : null;
  return (
    <SettingsSection
      title={t`Usage`}
      testId="bot-settings-usage"
      aside={
        plan === null ? (
          <Trans>
            Last 7 days · {tokens} tokens · est. {cost}
          </Trans>
        ) : (
          <Trans>
            Last 7 days · {tokens} tokens · est. {cost} · plan {plan}
          </Trans>
        )
      }
    >
      <div
        role="img"
        aria-label={t`Tokens per day, last 7 days`}
        className="flex h-28 items-end gap-2"
      >
        {bars.map((bar, index) => (
          <div
            key={bar.day}
            data-testid={`bot-usage-bar-${bar.day}`}
            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
          >
            <span className="text-muted-foreground text-caption">
              {formatTokensCompact(bar.tokens)}
            </span>
            <span
              className={
                index === bars.length - 1
                  ? "bg-foreground rounded-control w-full"
                  : "bg-muted-foreground/60 rounded-control w-full"
              }
              style={{ height: `${bar.heightPct}%` }}
            />
            <span className="text-muted-foreground text-caption">
              {i18n.date(new Date(dayMs(bar.day)), { weekday: "short", timeZone: "UTC" })}
            </span>
          </div>
        ))}
      </div>
      {usage.totals.unpricedRuns > 0 && (
        <p className="text-muted-foreground text-label" data-testid="bot-usage-unpriced">
          {t`Some runs used a model without a known price and aren’t included in the cost.`}
        </p>
      )}
      <p className="text-muted-foreground text-label">
        {t`Tokens and estimated cost by day. Cost is on your own key and doesn’t count toward your daily limits.`}
      </p>
      <ComputerUsageRow mode="byok" usage={accessUsage} />
    </SettingsSection>
  );
}
