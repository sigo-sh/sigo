// Prediction 详情屏体（照稿 pred-detail.jsx）——**全只读**（SIGLA-544 决策 1）。
//
// 稿有而本版**刻意不渲**的两块：底部固定的 Buy Yes / Buy No 动作条（写路径，需独立 testnet QA），
// 以及 Discussion / Related / 我的持仓（各自一整套取数与身份，超出首版）。
// 不渲比渲成 disabled 更诚实：一个通向死胡同的活 CTA 是本仓刚吃过的亏（SIGLA-504）。
import { ScrollView, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { PredictionDetailView } from "@sigla/prediction";
import { formatCents, priceToCents } from "@sigla/prediction/shell";

import { Card, Screen } from "../../../ui";
import { PredictionThumb } from "../PredictionThumb";
import { PriceReadout } from "../PriceReadout";
import { ProbGauge } from "../ProbGauge";
import { DetailChartCard } from "./DetailChartCard";
import { DetailStatStrip } from "./DetailStatStrip";
import { OutcomeLadder } from "./OutcomeLadder";

/** updown 盘的读数块（Up/Down ≠ Yes/No，另有一支投影，故不走候选梯）。 */
function UpDownBlock({ view }: { view: Extract<PredictionDetailView, { kind: "updown" }> }) {
  const { t } = useLingui();
  return (
    <Card className="gap-3.5">
      <View className="flex-row items-center gap-3">
        <ProbGauge chance={view.upChance.toNumber()} label={t`Up`} size={58} tone="updown" />
        <Text className="text-body font-medium text-muted-foreground">
          {view.ticker ?? view.title}
        </Text>
      </View>
      <View className="flex-row gap-2">
        <PriceReadout
          side="up"
          big
          label={t`Up`}
          price={formatCents(priceToCents(view.upChance))}
        />
        <PriceReadout
          side="down"
          big
          label={t`Down`}
          price={formatCents(priceToCents(view.downChance))}
        />
      </View>
    </Card>
  );
}

export function PredictionDetailScreen({
  view,
  locale,
}: {
  view: PredictionDetailView;
  locale: string;
}) {
  return (
    <Screen surface="plain">
      <ScrollView
        testID="prediction-detail"
        className="flex-1"
        contentContainerClassName="gap-3 px-gutter pb-16 pt-3"
      >
        <View className="flex-row items-start gap-3">
          <PredictionThumb imageUrl={view.imageUrl} size={48} />
          <Text className="min-w-0 flex-1 text-title-lg font-extrabold leading-tight text-foreground">
            {view.title}
          </Text>
        </View>

        {/* updown 的曲线是**标的资产价**（Chainlink）不是概率历史——两个量、两套取数，首版只渲读数。 */}
        {view.kind === "updown" ? <UpDownBlock view={view} /> : <DetailChartCard view={view} />}

        <DetailStatStrip view={view} locale={locale} />

        {view.kind === "updown" ? null : <OutcomeLadder rows={view.outcomes} />}

        {/* 结算说明（照稿 Resolution 卡）——文案与 web 详情页**逐字同一条 msgid**：
            两壳讲同一套结算机制，各写一份迟早分家。判官是 docs.polymarket.com。 */}
        <Card className="gap-2">
          <Text className="text-body font-bold text-foreground">
            <Trans>Resolution</Trans>
          </Text>
          <Text className="text-label leading-5 text-muted-foreground">
            <Trans comment="Resolution does not automatically pay users: winning outcome tokens must be redeemed for pUSD; losing tokens are worth zero.">
              After the market resolves, each winning outcome token can be redeemed for $1.00 in
              pUSD. Losing outcome tokens are worth $0. Trading stops once the market resolves.
            </Trans>
          </Text>
        </Card>
      </ScrollView>
    </Screen>
  );
}
