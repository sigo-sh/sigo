// 用量（SIGLA-1665）——overlay `/bot-usage`，Bot 设置进入。所有者级：近 7 个 UTC 日的 token 用量与约花费（合计 + 按日 × bot
// 明细，服务端从 `runs` 聚合），以及今日检索 / 推送配额余量（`GET /quota`）。花费按白名单静态价格表估算（OpenRouter 用响应
// 里的 cost），一律标「约」。按模型接入方式分叉（SIGLA-1948，稿 `mobile-bot-usage` · access）：托管 = 每日额度卡（SIGLA-1947，
// 含新人加赠到期）+ 近 7 日每日额度已用比例 +「Need more? Use your own API key」，不出现 token、美元数、provider、模型名；
// 自带 key = 「No limit」+ 上面的 token 与约花费。
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useBotModelAccess,
  useBotQuota,
  useBotUsage,
  type BotUsage,
  type ModelUsageView,
  type QuotaUsage,
  type UsageTotals,
} from "@sigla/bot";
import { groupUsageByDay } from "@sigla/bot/shell";
import { formatDate, safeBN } from "@sigla/shared-kernel";

import { compactAmount } from "../../../platform/format/compactAmount";
import { formatEstimatedUsd } from "../../../platform/format/usd";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Callout,
  EmptyState,
  Header,
  LoadingPanel,
  Screen,
  SectionTitle,
  SettingsGroup,
  SettingsRow,
  StatePanel,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { ComputerUsageGroup } from "./ComputerUsageGroup";
import { HostedUsageHistory } from "./HostedUsageHistory";
import { HostedUsageLimit } from "./HostedUsageLimit";

/** UTC 日 → 设备本地的日期文案：取当天正午，±12 h 时区内都落在同一天。 */
function dayMs(day: string): number {
  return Date.parse(`${day}T12:00:00.000Z`);
}

function useTokensLabel(): (totals: UsageTotals) => string {
  const { i18n } = useLingui();
  return (totals) => {
    const input = compactAmount(safeBN(totals.inputTokens));
    const output = compactAmount(safeBN(totals.outputTokens));
    return i18n._(msg({ message: `${ph({ input })} in · ${ph({ output })} out` }));
  };
}

export function BotUsageScreen() {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const access = useBotModelAccess(session, demand);

  return (
    <Screen surface="grouped" underHeader testID="bot-usage-screen">
      <Header title={t`Usage`} border={false} />
      {access.isError ? (
        <UsageError onRetry={() => void access.refetch()} />
      ) : access.data === undefined ? (
        <LoadingPanel testID="bot-usage-loading" fill />
      ) : access.data.mode === "hosted" ? (
        <HostedUsage usage={access.data.usage} />
      ) : (
        <OwnKeyUsage accessUsage={access.data.usage} />
      )}
    </Screen>
  );
}

function UsageError({ onRetry }: { onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <StatePanel
      testID="bot-usage-error"
      fill
      tone="short"
      message={t`Couldn’t load usage. Check your connection and try again.`}
      onRetry={onRetry}
    />
  );
}

function HostedUsage({ usage }: { usage: ModelUsageView }) {
  const { t } = useLingui();
  const router = useRouter();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-6 px-gutter pb-10 pt-3"
    >
      <HostedUsageLimit usage={usage} />
      <ComputerUsageGroup mode="hosted" usage={usage} />
      <HostedUsageHistory usage={usage} />
      <SettingsGroup>
        <SettingsRow
          testID="bot-usage-own-key"
          label={t`Need more? Use your own API key`}
          chevron
          accessibilityRole="button"
          onPress={() => router.push("/bot-models")}
          last
        />
      </SettingsGroup>
    </ScrollView>
  );
}

/** `accessUsage`：平台额度用量，BYOK 下只有云电脑扣它（云电脑用量组）。 */
function OwnKeyUsage({ accessUsage }: { accessUsage: ModelUsageView }) {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const usage = useBotUsage(session, demand);
  const quota = useBotQuota(session, demand).data;
  const quotaLeft = ({ remaining, perDay }: QuotaUsage) =>
    t({ message: `${remaining} of ${perDay} left` });

  if (usage.isError) return <UsageError onRetry={() => void usage.refetch()} />;
  if (usage.data === undefined) return <LoadingPanel testID="bot-usage-loading" fill />;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-4 px-gutter pb-10 pt-2"
    >
      <SettingsGroup>
        <SettingsRow
          testID="bot-usage-own-key-limit"
          label={t`Using your own API key`}
          value={t`No limit`}
          last
        />
      </SettingsGroup>
      <ComputerUsageGroup mode="byok" usage={accessUsage} />
      <UsageSummary usage={usage.data} />
      {quota !== undefined && (
        <SettingsGroup title={t`Today’s quota`}>
          <SettingsRow
            testID="bot-usage-quota-push"
            label={t`Notifications`}
            value={quotaLeft(quota.push)}
          />
          <SettingsRow
            testID="bot-usage-quota-search"
            label={t`Web searches`}
            value={quotaLeft(quota.search)}
            last
          />
        </SettingsGroup>
      )}
      <UsageByDay usage={usage.data} />
      <Text className="text-caption text-text-3">
        {t`Estimated from your provider’s prices. The actual bill comes from your provider.`}
      </Text>
    </ScrollView>
  );
}

function UsageSummary({ usage }: { usage: BotUsage }) {
  const { t, i18n } = useLingui();
  const tokensLabel = useTokensLabel();
  const { totals } = usage;
  const cached = compactAmount(safeBN(totals.cachedTokens));
  return (
    <>
      <SettingsGroup title={t`Last 7 days`}>
        <SettingsRow
          testID="bot-usage-total-cost"
          label={t`Estimated cost`}
          value={formatEstimatedUsd(safeBN(totals.costEstimateUsd))}
        />
        {totals.planRuns > 0 && (
          // 订阅套餐占的额度单独列，不并进约花费（ADR-0287 §8）
          <SettingsRow
            testID="bot-usage-total-plan"
            label={t`Plan allowance used`}
            value={formatEstimatedUsd(safeBN(totals.planAllowanceUsd))}
            sub={t`From your subscription plan, not billed per token.`}
          />
        )}
        <SettingsRow
          testID="bot-usage-total-tokens"
          label={t`Tokens`}
          value={tokensLabel(totals)}
          sub={i18n._(msg({ message: `${ph({ cached })} served from cache` }))}
        />
        <SettingsRow
          testID="bot-usage-total-runs"
          label={t({ message: "Runs", context: "run-count" })}
          value={String(totals.runs)}
          last
        />
      </SettingsGroup>
      {totals.unpricedRuns > 0 && (
        <Callout tone="info" testID="bot-usage-unpriced">
          {t`Some runs used a model without a known price and aren’t included in the cost.`}
        </Callout>
      )}
    </>
  );
}

function UsageByDay({ usage }: { usage: BotUsage }) {
  const { t, i18n } = useLingui();
  const tokensLabel = useTokensLabel();
  const days = groupUsageByDay(usage.buckets);
  if (days.length === 0) {
    return (
      <EmptyState
        testID="bot-usage-empty"
        icon="stats-chart-outline"
        text={t`No runs in the last 7 days.`}
      />
    );
  }
  return (
    <View className="gap-4">
      <SectionTitle>{t`By day`}</SectionTitle>
      {days.map(({ day, buckets }) => (
        <SettingsGroup key={day} title={formatDate(dayMs(day), i18n.locale)}>
          {buckets.map((bucket, index) => (
            <SettingsRow
              key={bucket.botId}
              testID={`bot-usage-${day}-${bucket.botId}`}
              label={bucket.botName}
              sub={tokensLabel(bucket)}
              value={formatEstimatedUsd(safeBN(bucket.costEstimateUsd))}
              last={index === buckets.length - 1}
            />
          ))}
        </SettingsGroup>
      ))}
    </View>
  );
}
