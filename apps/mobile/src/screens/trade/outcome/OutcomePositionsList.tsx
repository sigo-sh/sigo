// Outcome 交易面底部 Positions 列表（设计稿 trade-outcome.jsx「outcome positions」）。
// 数据 = 内核 `useOutcomePositions`（账户全部 Outcome 持仓，不混 perps / spot），过滤走内核
// `filterOutcomePositions` 的 active 身份键（questionId / outcomeId），不按标题匹配；
// 本列表只做装配与格式化，估值 / PnL 不在 RN 里裸算。读与「仅当前市场」视图态归 `OutcomeAccountPanel`
// （tab 计数要与列表同源）。
// 点行 = 打开对应市场详情；Sell = 把「该结果 + 侧 + sell 方向」交给交易面，不直接成交。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { OutcomePosition } from "@sigla/outcome";
import type { Address } from "@sigla/shared-kernel";

import {
  outcomeDetailHref,
  useOpenOutcomeTrade,
} from "../../../platform/market-picker/outcomeTradeEntry";
import { LoadingPanel } from "../../../ui";
import { CheckRow } from "../CheckRow";
import { OutcomePositionRow } from "./OutcomePositionRow";

export function OutcomePositionsList({
  address,
  positions,
  visible,
  isLoading,
  isError,
  onlyActiveMarket,
  onToggleOnlyActiveMarket,
  onSellTargetSelected,
}: {
  readonly address: Address | undefined;
  /** 账户全部 Outcome 持仓（未过滤）：空态判据看它，不看过滤后的 `visible`。 */
  readonly positions: ReadonlyArray<OutcomePosition>;
  readonly visible: ReadonlyArray<OutcomePosition>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onlyActiveMarket: boolean;
  readonly onToggleOnlyActiveMarket: () => void;
  /** Sell 选中目标后回调：下单表单在面板上方，宿主据此滚回表单，免得点了像没反应。 */
  readonly onSellTargetSelected?: (() => void) | undefined;
}) {
  const openOutcomeTrade = useOpenOutcomeTrade();
  const { t } = useLingui();
  const router = useRouter();

  const openMarket = (position: OutcomePosition) => {
    if (position.tradeSlug === undefined) return;
    router.push(outcomeDetailHref(position.tradeSlug));
  };
  const sell = (position: OutcomePosition) => {
    if (position.tradeSlug === undefined) return;
    const slug = position.tradeSlug;
    // 面板本身就住在 Trade tab：选中目标 + 投递方向即可，不再 navigate（同 tab 再 navigate 会
    // 起第二个交易屏，方向意图被那份不活跃的 Provider 认领、活跃表单落空）。
    openOutcomeTrade(slug, "sell", () => undefined);
    onSellTargetSelected?.();
  };

  if (address === undefined) {
    return (
      <Text className="font-normal py-6 text-center text-body text-text-3">
        <Trans>Sign in to view positions and open orders</Trans>
      </Text>
    );
  }
  if (positions.length === 0 && isLoading) {
    return <LoadingPanel testID="outcome-positions-loading" />;
  }
  if (positions.length === 0 && isError) {
    return (
      <Text
        testID="outcome-positions-error"
        accessibilityRole="alert"
        className="font-normal py-6 text-center text-body text-text-3"
      >
        <Trans>Failed to load positions</Trans>
      </Text>
    );
  }
  if (positions.length === 0) {
    return (
      <Text
        testID="outcome-positions-empty"
        className="font-normal py-6 text-center text-body text-text-3"
      >
        <Trans>No open positions</Trans>
      </Text>
    );
  }
  return (
    <View>
      <View className="mb-1">
        <CheckRow
          testID="outcome-positions-only-active-market"
          on={onlyActiveMarket}
          label={t`Hide Other Symbols`}
          onToggle={onToggleOnlyActiveMarket}
        />
      </View>
      {visible.length === 0 ? (
        <Text
          testID="outcome-positions-empty-market"
          className="font-normal py-6 text-center text-body text-text-3"
        >
          <Trans>No positions in this market</Trans>
        </Text>
      ) : (
        visible.map((position, index) => (
          <View
            key={position.coin}
            className={`py-3.5 ${index === visible.length - 1 ? "" : "border-b border-hair"}`}
          >
            <OutcomePositionRow
              position={position}
              showTitle
              showSlot={(position.browseMarket?.slots.length ?? 0) > 1}
              onOpen={position.tradeSlug === undefined ? undefined : () => openMarket(position)}
              onSell={position.tradeSlug === undefined ? undefined : () => sell(position)}
            />
          </View>
        ))
      )}
    </View>
  );
}
