// 头条横幅（照稿 pred-list.jsx `FeaturedBanner`）—— Trending 默认态独有；分类面没有它，
// 头条那张会退回网格（否则它会凭空消失，同 web `PredictionPage` 的处理）。
//
// ⚠️ 稿里横幅带一张概率曲线，本票**不渲**：曲线要么再造一份「卡 → 序列」投影（壳侧造投影是硬禁），
// 要么给内核 `.` 门加导出——两者都超出「首版只读面」的范围。详情面的曲线照渲（那条有现成投影）。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { HeadlineCardView } from "@sigla/prediction";
import { formatEndDate } from "@sigla/prediction/shell";

import { compactUsd } from "../../../platform/format/compactUsd";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, Icon } from "../../../ui";
import { PredictionThumb } from "../PredictionThumb";
import { ProbGauge } from "../ProbGauge";
import { BinaryCardPrices } from "./BinaryCardBody";
import { MULTI_CARD_ROWS, MultiCardOutcomes } from "./MultiCardBody";

export function FeaturedBanner({ card, locale }: { card: HeadlineCardView; locale: string }) {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useLingui();
  const moreCount = card.kind === "multi" ? card.outcomes.length - MULTI_CARD_ROWS : 0;

  return (
    <Card pad="none">
      <Pressable
        testID="prediction-featured"
        accessibilityRole="button"
        accessibilityLabel={card.title}
        onPress={() => router.push({ pathname: "/prediction/[slug]", params: { slug: card.slug } })}
        className="gap-3.5 p-4"
      >
        <View className="flex-row items-start gap-3">
          <PredictionThumb imageUrl={card.imageUrl} size={42} />
          <View className="min-w-0 flex-1">
            <View className="mb-1.5 self-start rounded-xs bg-primary-dim px-[7px] py-0.5">
              <Text className="text-caption font-semibold uppercase text-primary">{t`Featured`}</Text>
            </View>
            <Text
              className="text-title font-extrabold leading-tight text-foreground"
              numberOfLines={3}
            >
              {card.title}
            </Text>
          </View>
          {card.kind === "binary" ? (
            <ProbGauge chance={card.yesChance.toNumber()} label={t`chance`} size={58} />
          ) : null}
        </View>

        {card.kind === "binary" ? (
          <BinaryCardPrices card={card} />
        ) : (
          <>
            <MultiCardOutcomes rows={card.outcomes} />
            {/* 🔴 截断必须自报：头条位**优先挑 multi**（`projectTrendingView`），八个候选只印三个
              而不说，读起来就是「这个市场只有三个结果」。同网格卡的 footer。 */}
            {card.outcomes.length > MULTI_CARD_ROWS ? (
              <Text className="text-label font-semibold text-text-3">
                <Trans>+{moreCount} more</Trans>
              </Text>
            ) : null}
          </>
        )}

        <View className="flex-row items-center gap-1.5">
          <Icon name="time-outline" size={13} color={colors.text3} />
          <Text className="text-label font-medium text-text-3">
            {formatEndDate(card.endDateIso, locale) ?? "—"}
          </Text>
          <Text className="text-label font-medium text-text-3">·</Text>
          <Text className="text-label font-semibold text-muted-foreground">
            <Trans>{compactUsd(card.volume)} Vol.</Trans>
          </Text>
        </View>
      </Pressable>
    </Card>
  );
}
