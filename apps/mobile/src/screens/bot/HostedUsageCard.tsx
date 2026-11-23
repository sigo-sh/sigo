// 每日额度卡身（稿 `mobile-bot-usage` · `mobile-bot-models`，ADR-0239 §9）：已用比例条 + 重置时刻 +「新人加赠 · N 天后到期」（SIGLA-1947，只在用量页）。
// 数据是 `GET /model-access`，比例 / 天数由 bot domain 算好，这里只格式化。
import { Text, View } from "react-native";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import type { ModelUsageView } from "@sigla/bot";
import { hostedUsageCard } from "@sigla/bot/shell";

import { Tag } from "../../ui";
import { useResetTime } from "./allowanceCopy";

const FILL = {
  normal: "bg-foreground",
  low: "bg-warning",
  exhausted: "bg-short",
} as const;

export function HostedUsageCard({
  usage,
  showWelcomeBonus = false,
}: {
  usage: ModelUsageView;
  showWelcomeBonus?: boolean;
}) {
  const { t } = useLingui();
  const resetTime = useResetTime();
  const card = hostedUsageCard(usage, new Date());
  const time = resetTime(card.resetsAt);
  const percent = card.usedPercent;
  return (
    <View testID="bot-usage-limit" className="gap-2.5 rounded-card bg-card px-4 py-3.5">
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 text-title font-semibold text-foreground">
          {t`Daily usage limit`}
        </Text>
        <Text className="text-label text-text-3">
          <Trans>Resets at {time}</Trans>
        </Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={t`Daily usage limit`}
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        className="h-1.5 overflow-hidden rounded-full bg-fill-2"
      >
        <View
          className={`h-full rounded-full ${FILL[card.tone]}`}
          style={{ width: `${percent}%` }}
        />
      </View>
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 text-body text-muted-foreground">
          {card.tone === "exhausted" ? (
            t`100% used · bots reply again after it resets`
          ) : (
            <Trans>{percent}% used</Trans>
          )}
        </Text>
        {showWelcomeBonus && card.welcomeBonusDaysLeft !== null && (
          <View testID="bot-usage-welcome-bonus">
            <Tag tone="accent">
              <Plural
                value={card.welcomeBonusDaysLeft}
                one="Welcome bonus · # day left"
                other="Welcome bonus · # days left"
              />
            </Tag>
          </View>
        )}
      </View>
    </View>
  );
}
