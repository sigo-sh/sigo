// 二元卡主体（照稿 `PredCard` 的 binary 分支）：标题行 + Yes 半环 + Yes/No 两格读数。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { BinaryPredictionCardView } from "@sigla/prediction";
import { formatCents } from "@sigla/prediction/shell";

import { PriceReadout } from "../PriceReadout";
import { ProbGauge } from "../ProbGauge";

export function BinaryCardGauge({ card }: { card: BinaryPredictionCardView }) {
  const { t } = useLingui();
  return <ProbGauge chance={card.yesChance.toNumber()} label={t`chance`} />;
}

export function BinaryCardPrices({ card }: { card: BinaryPredictionCardView }) {
  const { t } = useLingui();
  return (
    <View className="flex-row gap-2">
      <PriceReadout
        side="yes"
        label={t`Yes`}
        price={formatCents(card.yesCents)}
        testID="prediction-card-yes"
      />
      <PriceReadout side="no" label={t`No`} price={formatCents(card.noCents)} />
    </View>
  );
}
