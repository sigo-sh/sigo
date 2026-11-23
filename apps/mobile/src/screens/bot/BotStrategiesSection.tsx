// Bot 资料页的 Strategies 区（SIGLA-2190，稿 `mobile-bot-detail`）：这个 Bot 在对话里写出的策略（按出处反查），和 Routines 同一
// 层级；行同策略列表（实盘与模拟各自一行，见 `botStrategyRows`），点进策略页；See all 进按这个 Bot 筛过的策略列表。说明收进 ⓘ。
// 没有策略（或读不到）不显示这一区。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { BotView } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useStrategies, type StrategyOwnerSession } from "@sigla/strategy";

import { Card, useSheetWith } from "../../ui";
import { InfoButton, StrategyInfoSheet, type StrategyInfoTopic } from "../strategies/StrategyInfo";
import { StrategyListRow } from "../strategies/StrategyListRow";
import { botStrategyRows } from "./botStrategyRows";

const NO_BOTS: ReadonlyMap<string, BotView> = new Map();

export function BotStrategiesSection({
  session,
  botId,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly botId: string;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const strategies = useStrategies(session, demand, { botId });
  const info = useSheetWith<StrategyInfoTopic>();
  const rows = botStrategyRows(strategies.data?.scripts ?? []);
  if (rows.length === 0) return null;
  return (
    <View className="gap-[7px]" testID="bot-detail-strategies">
      <View className="flex-row items-center justify-between px-gutter">
        <View className="flex-row items-center gap-[4px]">
          <Text className="text-label text-text-3">{t`Strategies`}</Text>
          <InfoButton
            testID="bot-detail-strategies-info"
            label={t`About this bot’s strategies`}
            onPress={() =>
              void info.present({
                title: t`This bot’s strategies`,
                description: t`Strategies this bot wrote in your conversation. They’re yours, so they keep running if you delete this bot. Paper is simulated money.`,
              })
            }
          />
        </View>
        <Pressable
          testID="bot-detail-strategies-all"
          accessibilityRole="link"
          accessibilityLabel={t`See all strategies created by this bot`}
          onPress={() => router.push({ pathname: "/strategies", params: { bot: botId } })}
        >
          <Text className="text-label font-medium text-primary">{t`See all`}</Text>
        </Pressable>
      </View>
      <Card pad="none" className="overflow-hidden">
        {rows.map(({ scriptId, row }, index) => (
          <StrategyListRow
            key={row.id}
            row={row}
            bots={NO_BOTS}
            templates={[]}
            divider={index < rows.length - 1}
            onPress={() => router.push({ pathname: "/strategy", params: { id: scriptId } })}
          />
        ))}
      </Card>
      <StrategyInfoSheet sheet={info} />
    </View>
  );
}
