// 资金费 + 结算倒计时（照设计稿 https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-trade.jsx：
// 订单簿列顶部，形态「费率 / 倒计时」一行）。
// 口径同 web MarketHeaderView：标签 `Funding / Countdown`，费率取 Ticker 的 1h funding。
// ⚠️ 稿把间隔画成 4h 是 Binance 假设，不跟——HL 每小时整点结算：
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
// 数据派生全复用 @sigla/perps（Ticker entity + hourly funding countdown），本组件只格式化。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useHourlyFundingCountdown, usePerpTicker } from "@sigla/perps";
import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";

import { signTone } from "../../../../platform/format/signedTone";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { SignedText } from "../../../../ui";

export function TradeFundingStrip({ coin }: { readonly coin: string }) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const ticker = usePerpTicker(coin, demand);
  const { countdownStr } = useHourlyFundingCountdown(demand);

  // countdownStr 自带 " / " 前缀（web 行情条同源），恰好就是稿里费率与倒计时之间的分隔。
  const countdown = countdownStr || " / --:--:--";
  const rateText =
    ticker === undefined ? "—" : `${withThousands(formatRatioPercent(ticker.funding, 4))}%`;

  return (
    <View className="mb-2">
      <Text className="text-caption font-medium text-text-3">{t`Funding / Countdown`}</Text>
      <View className="mt-0.5 flex-row items-center">
        <SignedText
          testID="trade-funding-rate"
          size="sm"
          mono
          weight="semibold"
          tone={signTone(ticker?.funding)}
          text={rateText}
        />
        <Text
          testID="trade-funding-countdown"
          className="text-label font-mono-semibold text-text-3"
        >
          {countdown}
        </Text>
      </View>
    </View>
  );
}
