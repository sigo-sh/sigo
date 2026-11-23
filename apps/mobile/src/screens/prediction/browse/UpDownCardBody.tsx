// updown 卡主体（照稿 crypto Up/Down 盘）：Up 半环 + Up/Down 两格读数。
//
// 🔴 Up/Down **不是** Yes/No：读模型为它单开了一支投影（`UpDownPredictionCardView`），
// 展示名也必须是 Up/Down，否则用户读到的方向是错的。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { UpDownPredictionCardView } from "@sigla/prediction";
import { formatCents } from "@sigla/prediction/shell";

import { PriceReadout } from "../PriceReadout";
import { ProbGauge } from "../ProbGauge";

export function UpDownCardGauge({ card }: { card: UpDownPredictionCardView }) {
  const { t } = useLingui();
  return <ProbGauge chance={card.upChance.toNumber()} label={t`Up`} tone="updown" />;
}

export function UpDownCardPrices({ card }: { card: UpDownPredictionCardView }) {
  const { t } = useLingui();
  return (
    <View className="flex-row gap-2">
      <PriceReadout side="up" label={t`Up`} price={formatCents(card.upCents)} />
      <PriceReadout side="down" label={t`Down`} price={formatCents(card.downCents)} />
    </View>
  );
}
