// Outcome 交易面底部账户面板（设计稿 trade-outcome.jsx「outcome positions / orders」）：
// `Positions (n)` / `Open Orders (n)` 两个 tab + History 入口。
// 两份读都在本层：tab 计数要与各自列表同源（同一份过滤后的行），列表组件只负责渲染。
// 「仅当前市场」是纯视图态不持久化（同 perps 面板「Hide other markets」）：回答「我现在想看什么」，不是交易偏好。
import { useState } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useOutcomePositions, type ActiveOutcomeMarket } from "@sigla/outcome";
import { outcomePositionMarketKeyOf } from "@sigla/outcome/shell";
import type { Address } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { LineTabs } from "../../../ui";
import { PanelHistoryLink, PanelRail } from "../TradePanelRail";
import { OutcomeOpenOrdersList } from "./OutcomeOpenOrdersList";
import { OutcomePositionsList } from "./OutcomePositionsList";
import { useOutcomeOpenOrdersRead } from "./useOutcomeOpenOrdersRead";

type PanelTab = "positions" | "orders";

export function OutcomeAccountPanel({
  address,
  market,
  onSellTargetSelected,
}: {
  readonly address: Address | undefined;
  readonly market: ActiveOutcomeMarket;
  /** Sell 选中目标后回调：下单表单在面板上方，宿主据此滚回表单，免得点了像没反应。 */
  readonly onSellTargetSelected?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const [tab, setTab] = useState<PanelTab>("positions");
  const [positionsOnlyActive, setPositionsOnlyActive] = useState(false);
  const [ordersOnlyActive, setOrdersOnlyActive] = useState(false);

  const activeMarketKey = outcomePositionMarketKeyOf(market.browseMarket);
  const { positions, visiblePositions, isLoading, isError } = useOutcomePositions(
    address,
    useScreenDemand(),
    positionsOnlyActive ? { side: "all", market: "active", activeMarketKey } : undefined,
  );
  const orders = useOutcomeOpenOrdersRead(address, ordersOnlyActive);

  // 加载 / 出错且无数据时不报数：`Positions (0)` 会被读成「没有持仓」。
  const positionsCountKnown =
    address === undefined || positions.length > 0 || !(isLoading || isError);
  const positionsCount = address === undefined ? 0 : visiblePositions.length;
  const ordersCountKnown =
    address === undefined || orders.state === "ready" || orders.state === "degraded";
  const ordersCount = address === undefined ? 0 : orders.rows.length;

  return (
    <View testID="outcome-positions-panel" className="px-gutter pt-[18px]">
      <LineTabs
        options={[
          {
            value: "positions",
            label: positionsCountKnown
              ? i18n._(msg({ message: `Positions (${ph({ count: positionsCount })})` }))
              : t`Positions`,
          },
          {
            value: "orders",
            label: ordersCountKnown
              ? i18n._(msg({ message: `Open Orders (${ph({ count: ordersCount })})` }))
              : t`Open Orders`,
          },
        ]}
        value={tab}
        onChange={setTab}
        right={
          <PanelRail>
            <PanelHistoryLink testID="outcome-positions-history" />
          </PanelRail>
        }
      />
      <View className="min-h-[200px] pt-3">
        {tab === "positions" ? (
          <OutcomePositionsList
            address={address}
            positions={positions}
            visible={visiblePositions}
            isLoading={isLoading}
            isError={isError}
            onlyActiveMarket={positionsOnlyActive}
            onToggleOnlyActiveMarket={() => setPositionsOnlyActive((prev) => !prev)}
            onSellTargetSelected={onSellTargetSelected}
          />
        ) : (
          <OutcomeOpenOrdersList
            address={address}
            read={orders}
            onlyActiveMarket={ordersOnlyActive}
            onToggleOnlyActiveMarket={() => setOrdersOnlyActive((prev) => !prev)}
          />
        )}
      </View>
    </View>
  );
}
