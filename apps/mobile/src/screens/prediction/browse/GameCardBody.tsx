// game 卡主体（照稿 `GameCard`）：两队各一行（队标 + 队名 + moneyline 价），三向盘多印一行平局。
//
// 🔴 队名用读模型给的 `title`（已是 `alias ?? name` 的回落链），**不自己去拼**；
// 「印不印比分」那半条判据（live）在壳：`isLiveGame` 是 domain 的唯一 live 定义，卡直接喂给它，
// 不新造第二套（@sigla/prediction predictionCard.ts 的注释）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Image } from "expo-image";

import type { GameOutcome, GamePredictionCardView } from "@sigla/prediction";
import { formatCents, isLiveGame } from "@sigla/prediction/shell";

import { capsuleShape, RAD } from "../../../ui";

// 美分 pill 高 30：胶囊，高度与圆角同源（capsuleShape，ADR-0203）。
const CENTS_PILL_SHAPE = capsuleShape(30);

function TeamRow({ outcome, showScore }: { outcome: GameOutcome; showScore: boolean }) {
  return (
    <View className="flex-row items-center gap-2.5">
      {outcome.logoUrl === null ? (
        <View className="h-[26px] w-[26px] rounded-full bg-fill-2" />
      ) : (
        <Image
          source={{ uri: outcome.logoUrl }}
          style={{ width: 26, height: 26, borderRadius: RAD.full }}
          contentFit="contain"
          // 默认 `'disk'` 不给内存层，而本次迁移的收益恰在内存层（ADR-0123 决策 4）。
          cachePolicy="memory-disk"
        />
      )}
      <Text className="min-w-0 flex-1 text-body font-semibold text-foreground" numberOfLines={1}>
        {outcome.title}
      </Text>
      {showScore && outcome.score !== null ? (
        <Text className="text-title font-extrabold tabular-nums text-foreground">
          {outcome.score}
        </Text>
      ) : null}
      <View
        className="min-w-[52px] items-center justify-center bg-fill-2 px-2.5"
        style={CENTS_PILL_SHAPE}
      >
        <Text className="text-body font-bold tabular-nums text-foreground">
          {formatCents(outcome.cents)}
        </Text>
      </View>
    </View>
  );
}

export function GameCardBody({ card, now }: { card: GamePredictionCardView; now: Date }) {
  const { t } = useLingui();
  const live = isLiveGame(card, now);
  return (
    <View className="gap-2.5">
      {card.outcomes.map((outcome) => (
        <TeamRow key={outcome.tokenId} outcome={outcome} showScore={live} />
      ))}
      {card.draw === null ? null : (
        <View className="flex-row items-center gap-2.5">
          <View className="h-[26px] w-[26px] rounded-full bg-fill-2" />
          <Text className="min-w-0 flex-1 text-body font-semibold text-muted-foreground">
            {t({ message: "Draw", context: "sports moneyline outcome" })}
          </Text>
          <View
            className="min-w-[52px] items-center justify-center bg-fill-2 px-2.5"
            style={CENTS_PILL_SHAPE}
          >
            <Text className="text-body font-bold tabular-nums text-foreground">
              {formatCents(card.draw.cents)}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
