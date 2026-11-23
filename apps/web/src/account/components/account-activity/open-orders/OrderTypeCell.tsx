/**
 * 「Type」格的展示——Open Orders 与 Order History 共用（官方两张表同一口径）。
 *
 * 官方 Type 列原样直出 HL 订单类型字面量，各语言都不翻译；唯一的改写是 trailing stop：协议字面量恒为
 * "Trailing Stop Market"，官方印裸串「Trailing Stop」（FINDINGS §4 实测）。它与其余 orderType 一样是
 * 协议字面量，不是界面文案，故不包 Trans（「跟踪止损」是下单面板选项卡的措辞，两个语境不同）。
 */
import type { JSX } from "react";

import { isTrailingStopOrderType } from "@sigla/perps/shell";

/** 官方 Type 列对 trailing stop 的短名。 */
const TRAILING_STOP_ORDER_TYPE_LABEL = "Trailing Stop";

export function OrderTypeCell({ orderType }: { readonly orderType: string }): JSX.Element {
  const isTrailingStop = isTrailingStopOrderType(orderType);
  return <>{isTrailingStop ? TRAILING_STOP_ORDER_TYPE_LABEL : orderType}</>;
}
