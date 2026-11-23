// 托管用量页的「Last 7 days」柱（稿 `mobile-bot-usage` · access=hosted，SIGLA-1948）：每天用掉每日额度的比例，满格 = 100%。
// 只有比例，不出现 token、美元数、provider、模型名（ADR-0239 §3）；百分比由 bot domain 算好，这里只排版。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { ModelUsageView } from "@sigla/bot";
import { hostedUsageHistory } from "@sigla/bot/shell";

import { SectionTitle } from "../../../ui";

/** 柱区高度（稿 120 − 上下内边距 28 − 标签行）。 */
const BAR_MAX = 62;

export function HostedUsageHistory({ usage }: { usage: ModelUsageView }) {
  const { t, i18n } = useLingui();
  const days = hostedUsageHistory(usage.history);
  if (days.length === 0) return null;
  return (
    <View className="gap-[7px]">
      <SectionTitle>{t`Last 7 days`}</SectionTitle>
      <View
        testID="bot-usage-history"
        accessible
        accessibilityRole="image"
        accessibilityLabel={t`Share of daily usage used, last 7 days`}
        className="h-[120px] flex-row items-end gap-2 rounded-card bg-card px-4 py-3.5"
      >
        {days.map((day) => (
          <View key={day.day} className="flex-1 items-center gap-1">
            <Text className="text-caption text-text-3">{`${day.usedPercent}%`}</Text>
            <View
              className={`w-full rounded-t-xs ${day.today ? "bg-foreground" : "bg-text-3"}`}
              // 柱高 = 已用百分比 × 柱区高（整数百分比，不是金额）
              style={{ height: (BAR_MAX * day.usedPercent) / 100 }}
            />
            <Text className="text-caption text-text-3">
              {day.today
                ? t({ message: "Today", context: "bot-usage-day" })
                : i18n.date(new Date(`${day.day}T12:00:00.000Z`), {
                    weekday: "short",
                    timeZone: "UTC",
                  })}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
