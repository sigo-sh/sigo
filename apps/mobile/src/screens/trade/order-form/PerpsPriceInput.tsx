// 限价输入只订阅价格、方向与 BBO。
//
// 价格键是 **`Best`（同侧最优价）**，不是 Mid（SIGLA-594）：buy 取 best bid、sell 取 best ask，
// 随草稿 side 实时改绑。这颗键的意图是**挂单**——mid 在宽 spread 下经常直接穿过盘口变 taker，
// 对手价更是把限价单当市价单用，两者都不是「按一下就把单挂在最优档」的语义。
// 取数只认 order ticket 发布的真实 BBO（`draft.bbo`），盘口 grouping 是展示偏好，不参与。
import { useLingui } from "@lingui/react/macro";

import type { PerpMarket } from "@sigla/perps";

import { usePerpsOrderFields, usePerpsOrderTicketContext } from "../PerpsOrderTicketContext";
import { TicketPriceField } from "../TicketPriceField";

export function PerpsPriceInput({ market }: { market: PerpMarket }) {
  const { t } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const draft = usePerpsOrderFields(["price", "side", "bbo", "capabilities"]);
  // 价格框只在需要限价时出现（限价 / 止损限价 / 止盈限价）。市价不占「Best market price」假框，
  // trigger-市价同样空着——订单类型已经说了执行方式。
  if (!draft.capabilities.needsLimitPrice) return null;
  // 字符清洗与键入期闸都在 `TicketPriceField` 内部（与 `OrderNumField` 价格档同形），本层只转发。
  const onPrice = (text: string) => ticket.dispatch({ type: "enterPrice", value: text });
  // 两处回填都走「协议量化」门并按草稿 side 取方向——回填值会被原样提交回去，用户看到的和签掉的
  // 必须是同一个数（ADR-0134 决策 1；提交侧见 `OrderSubmitter`，同一个门同一组参数）。失焦规整那一处
  // 挂在 `TicketPriceField` 内部（± 下岗后它是唯一的框内量化入口，ADR-0136 决策 5），本层只把
  // `market` / `side` 喂进去。
  // 同侧最优价：买单挂 best bid、卖单挂 best ask（都留在盘口自己那一侧，不穿过 spread）。
  const bestPrice = draft.side === "buy" ? draft.bbo?.bid : draft.bbo?.ask;
  const onBest = () => {
    if (bestPrice === undefined) return;
    ticket.dispatch({ type: "enterPrice", value: market.roundToValidTick(bestPrice, draft.side) });
  };

  return (
    <TicketPriceField
      testID="order-price-input"
      bestTestID="order-best-price"
      label={t`Price`}
      value={draft.price}
      onChangeText={onPrice}
      market={market}
      side={draft.side}
      onBest={onBest}
      bestDisabled={bestPrice === undefined}
    />
  );
}
