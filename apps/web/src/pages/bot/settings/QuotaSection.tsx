// 设置页「Daily limits」区（SIGLA-1815）：今日推送 / 检索余量，只读。
import { Trans, useLingui } from "@lingui/react/macro";

import { useBotQuota, type BotOwnerSession, type QuotaUsage } from "@sigla/bot";
import { formatPercent, safeBN, type MarketDataDemand } from "@sigla/shared-kernel";

import { SettingsSection } from "./SettingsSection";

/** 已用占比（整数百分比串）；perDay 为 0 时恒 0。比例展示，走 BigNumber。 */
function usedPct({ used, perDay }: QuotaUsage): string {
  if (perDay <= 0) return "0";
  return formatPercent(safeBN(used).dividedBy(perDay).times(100), 0);
}

function QuotaRow({
  label,
  quota,
  testId,
}: {
  readonly label: string;
  readonly quota: QuotaUsage;
  readonly testId: string;
}) {
  const remaining = quota.remaining;
  return (
    <div className="flex flex-col gap-1.5" data-testid={testId}>
      <div className="text-body-lg flex items-baseline justify-between">
        <span>{label}</span>
        <span className="text-muted-foreground">
          <Trans>{remaining} left</Trans>
        </span>
      </div>
      <div className="bg-fill-2 h-1.5 overflow-hidden rounded-full">
        <div
          className="bg-foreground h-full rounded-full"
          style={{ width: `${usedPct(quota)}%` }}
        />
      </div>
    </div>
  );
}

export function QuotaSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const quota = useBotQuota(session, demand).data;
  if (quota === undefined) return null;
  const pushPerDay = quota.push.perDay;
  const searchPerDay = quota.search.perDay;
  return (
    <SettingsSection title={t`Daily limits`} testId="bot-settings-quota">
      <QuotaRow label={t`Notifications`} quota={quota.push} testId="bot-settings-quota-push" />
      <QuotaRow label={t`Web searches`} quota={quota.search} testId="bot-settings-quota-search" />
      <p className="text-muted-foreground text-label">
        <Trans>
          Each day allows {pushPerDay} notifications and {searchPerDay} web searches. Alerts past
          the limit stay in the conversation.
        </Trans>
      </p>
    </SettingsSection>
  );
}
