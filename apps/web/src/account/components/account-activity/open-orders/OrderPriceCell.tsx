/**
 * 挂单表 perps 行的 Price 格：限价按市场精度印并可改单；触发单的 Market 变体那格是滑点保护价，
 * 印 `Market`、官方无改单入口（SIGLA-195）。只读视角（`isModifiable` 为假）同格式、无铅笔。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { Order, PerpMarket } from "@sigla/perps";

import { EditableCell } from "./EditableCell";

export function OrderPriceCell({
  order,
  market,
  isModifiable,
  editing,
  pending,
  onEdit,
  onSubmit,
  onCancel,
}: {
  readonly order: Order;
  readonly market: PerpMarket;
  /** 本行有改单写入口（交互视角）。 */
  readonly isModifiable: boolean;
  readonly editing: boolean;
  readonly pending: boolean;
  readonly onEdit: () => void;
  readonly onSubmit: (raw: string) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const executionPrice = order.executionPrice;
  // 订单价是 HL 权威值的镜像：按价格自身 5 sig figs 定长，不依赖 mid（SIGLA-1239）。
  // 改单回填要 canonical 裸串（可被 parse 读回）；展示串经数字格式门面，分隔符随偏好，不能反解。
  const rawPrice =
    executionPrice.kind === "limit"
      ? market.formatOfficialPriceForDisplay(executionPrice.value, executionPrice.value)
      : "";

  return (
    <EditableCell
      value={
        executionPrice.kind === "market" ? (
          <Trans context="order-type">Market</Trans>
        ) : (
          market.formatOfficialPriceFormattedForDisplay(executionPrice.value, executionPrice.value)
        )
      }
      editInitial={rawPrice}
      editable={isModifiable && executionPrice.kind === "limit"}
      editing={editing}
      pending={pending}
      testId="order-px"
      accepts={(raw) => market.acceptsPriceInput(raw)}
      onEdit={onEdit}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  );
}
