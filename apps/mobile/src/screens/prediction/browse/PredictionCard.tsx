// 浏览网格卡（照稿 pred-cards.jsx `PredCard` / `GameCard`）—— 按读模型的 `kind` 判别联合分流四种主体。
//
// 分流依据恒是 `card.kind`（domain 已经分好），壳不再二次判断事件形态；`projectPredictionCards`
// 已把渲不出卡的事件滤掉，故这里没有 `unsupported` 分支。
// 整卡可点 → 详情（只读）。稿里的 Yes/No 买入按钮在本票渲成读数，理由见 PriceReadout。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { PredictionCardView } from "@sigla/prediction";
import { formatEndDate } from "@sigla/prediction/shell";

import { compactUsd } from "../../../platform/format/compactUsd";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, Icon } from "../../../ui";
import { PredictionThumb } from "../PredictionThumb";
import { BinaryCardGauge, BinaryCardPrices } from "./BinaryCardBody";
import { GameCardBody } from "./GameCardBody";
import { MULTI_CARD_ROWS, MultiCardOutcomes } from "./MultiCardBody";
import { UpDownCardGauge, UpDownCardPrices } from "./UpDownCardBody";

interface PredictionCardProps {
  card: PredictionCardView;
  /** 渲染时刻——`isLiveGame` 需要它；由列表统一给，避免每张卡各读一次时钟读出不同的「现在」。 */
  now: Date;
  locale: string;
}

/** 头部右上角的半环：binary / updown 各有各的口径，其余 kind 不出环。 */
function CardGauge({ card }: { card: PredictionCardView }) {
  if (card.kind === "binary") return <BinaryCardGauge card={card} />;
  if (card.kind === "updown") return <UpDownCardGauge card={card} />;
  return null;
}

function CardBody({ card, now }: { card: PredictionCardView; now: Date }) {
  switch (card.kind) {
    case "binary":
      return <BinaryCardPrices card={card} />;
    case "updown":
      return <UpDownCardPrices card={card} />;
    case "multi":
      return <MultiCardOutcomes rows={card.outcomes} />;
    case "game":
      return <GameCardBody card={card} now={now} />;
  }
}

export function PredictionCard({ card, now, locale }: PredictionCardProps) {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useLingui();
  const moreCount = card.kind === "multi" ? card.outcomes.length - MULTI_CARD_ROWS : 0;
  const endLabel = formatEndDate(card.endDateIso, locale) ?? "—";

  return (
    <Card pad="none">
      <Pressable
        testID={`prediction-card-${card.slug}`}
        accessibilityRole="button"
        accessibilityLabel={card.title}
        onPress={() => router.push({ pathname: "/prediction/[slug]", params: { slug: card.slug } })}
        className="gap-3 p-[15px]"
      >
        <View className="flex-row items-start gap-2.5">
          <PredictionThumb imageUrl={card.imageUrl} />
          <Text
            className="min-w-0 flex-1 text-body font-semibold leading-tight text-foreground"
            numberOfLines={2}
          >
            {card.title}
          </Text>
          <CardGauge card={card} />
        </View>

        <CardBody card={card} now={now} />

        <View className="flex-row items-center gap-3 border-t border-hair pt-2.5">
          <Text className="text-label font-semibold text-muted-foreground">
            <Trans>{compactUsd(card.volume)} Vol.</Trans>
          </Text>
          {moreCount > 0 ? (
            <Text className="text-label font-semibold text-text-3">
              <Trans>+{moreCount} more</Trans>
            </Text>
          ) : null}
          <View className="ml-auto flex-row items-center gap-1">
            <Icon name="time-outline" size={13} color={colors.text3} />
            {/* accessibilityLabel 在 RN 上是**替换**元素文本，只写 `Ends` 会让读屏永远读不到日期。 */}
            <Text
              className="text-label font-medium text-text-3"
              accessibilityLabel={`${t`Ends`} ${endLabel}`}
            >
              {endLabel}
            </Text>
          </View>
        </View>
      </Pressable>
    </Card>
  );
}
