// outcome 定位串落地（ADR-0180 §4）：OutcomeSlug / raw outcome coin（通知）→ Outcome 完整详情屏，
// slug 自带的结果与侧作为详情的初始选择。universe 加载中保持 loading，不提前回落；加载完仍查不到
// （或已无可展示的卡片）→ 回落默认 perp 进 Trade tab，不留陈旧的详情 / 买入入口。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useOutcomeLocator } from "@sigla/outcome";
import { DEFAULT_PERP_COIN } from "@sigla/perps/shell";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Header, Screen } from "../../ui";
import { OpenTradeSurface } from "./market-redirect/OpenTradeSurface";
import { OutcomeDetailScreen } from "./OutcomeDetailScreen";

export function OutcomeLocatorScreen({ locator }: { locator: string }) {
  const { t } = useLingui();
  const { isLoading, resolved, card } = useOutcomeLocator(locator, useScreenDemand());
  if (!isLoading && (resolved === null || card === null)) {
    return <OpenTradeSurface target={{ kind: "perp", locator: DEFAULT_PERP_COIN }} />;
  }
  if (resolved === null || card === null) {
    return (
      <Screen surface="plain">
        <Header title={t`Market`} />
        <Text className="p-5 text-muted-foreground">{t`Loading market…`}</Text>
      </Screen>
    );
  }
  const { market, slot, side } = resolved.target;
  return (
    <OutcomeDetailScreen
      // 换定位串（通知 / deeplink 再次进入）整屏重置选择态，不沿用上一个市场的结果 / 盘口侧。
      key={locator}
      market={market}
      card={card}
      initial={{ outcomeId: slot.outcomeId, side: side.side }}
    />
  );
}
