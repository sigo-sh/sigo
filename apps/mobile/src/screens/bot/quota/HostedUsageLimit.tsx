// 用量页顶部的每日额度（稿 `mobile-bot-usage` · access=hosted，ADR-0239 §9）：卡身 + 说明。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { ModelUsageView } from "@sigla/bot";

import { HostedUsageCard } from "../HostedUsageCard";

export function HostedUsageLimit({ usage }: { usage: ModelUsageView }) {
  const { t } = useLingui();
  return (
    <View className="gap-[7px]">
      <HostedUsageCard usage={usage} showWelcomeBonus />
      <Text className="px-4 text-label text-text-3">
        {t`Covers chat and routines across all your bots.`}
      </Text>
    </View>
  );
}
