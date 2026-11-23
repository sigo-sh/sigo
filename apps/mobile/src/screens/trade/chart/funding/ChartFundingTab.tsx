// 行情详情屏 · 资金费 tab（mobile-chart）—— Funding Rate（按正负染色）· Next Funding（到下一整点倒计时）
// · Interval（HL 每小时结算 = Every 1h）· Open Interest + 机制说明。
// ⚠️ HL funding 每小时整点结算（非 mockup 写死的 4h）：nextHourlyFundingTs 收编该口径。
// Predicted Rate 砍（mockup 是假的 funding×1.1；真预测费率需 HL premium 公式，PRD out of scope）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useHourlyFundingCountdown, usePerpTicker, type PerpMarket } from "@sigla/perps";
import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";

import { compactUsd } from "../../../../platform/format/compactUsd";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { Card, Divider, Row, type RowTone } from "../../../../ui";
import { ChartFundingHistory } from "./ChartFundingHistory";

export function ChartFundingTab({ market }: { market: PerpMarket }) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const ticker = usePerpTicker(market.coin, demand);

  // funding 倒计时：每秒 re-render 让 nextHourlyFundingTs 跨整点滚到下一小时（口径同 MarketHeader）。
  const { countdownStr } = useHourlyFundingCountdown(demand);
  const countdown = countdownStr ? countdownStr.slice(3) : "--:--:--";

  const fundingText =
    ticker === undefined ? "—" : `${withThousands(formatRatioPercent(ticker.funding, 4))}%`;
  const fundingTone: RowTone | undefined =
    ticker === undefined ? undefined : ticker.funding.gte(0) ? "long" : "short";

  return (
    <View testID="chart-panel-funding" className="gap-3">
      <Card testID="funding-snapshot" pad="none" className="overflow-hidden">
        <Row
          size="lg"
          inset
          mono={false}
          label={t`Funding rate`}
          value={fundingText}
          tone={fundingTone}
        />
        <Row size="lg" inset divider mono={false} label={t`Next funding`} value={countdown} />
        <Row size="lg" inset divider mono={false} label={t`Interval`} value={t`Every hour`} />
        <Row
          size="lg"
          inset
          divider
          mono={false}
          label={t`Open interest`}
          value={ticker === undefined ? "—" : compactUsd(ticker.oiUsd)}
        />
        <Divider />
        <View className="px-3.5 py-3">
          <Text className="font-normal text-label leading-5 text-text-3">
            {t`Funding is exchanged between longs and shorts every hour. A positive rate means longs pay shorts.`}
          </Text>
        </View>
      </Card>
      <ChartFundingHistory coin={market.coin} />
    </View>
  );
}
