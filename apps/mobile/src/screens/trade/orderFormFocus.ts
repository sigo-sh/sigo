import { createContext, use, useRef, type Ref } from "react";
import type { TextInputInstance } from "react-native";

import type { OrderDraftIssueField } from "@sigla/perps";
import type { SpotOrderIssueField } from "@sigla/spot";

/**
 * 下单表单可被程序化 focus 的输入槽 = 内核提交尝试给出的 `focus`（perps `OrderDraftIssueField` /
 * spot `SpotOrderIssueField`，ADR-0107 Addendum B2）。该聚焦哪格由内核决定，壳只负责把格子找出来。
 */
export type OrderFormFocusTarget = OrderDraftIssueField | SpotOrderIssueField;

export interface OrderFormFocusApi {
  readonly register: (target: OrderFormFocusTarget, focus: () => void) => () => void;
  readonly focus: (target: OrderFormFocusTarget) => void;
}

export const OrderFormFocusContext = createContext<OrderFormFocusApi | null>(null);

export function useOrderFormFocus(): OrderFormFocusApi | null {
  return use(OrderFormFocusContext);
}

/**
 * 把输入本体注册进当前表单的 focus 表；无 Provider 时是空操作（单测 OrderActions 不必挂表单）。
 * 传数组 = 同一个输入承接多个目标（如随单 TP 触发价同时是区块级 `attachedTpsl` 与腿级 `attachedTp`）。
 */
export function useOrderFormFieldFocus(
  target: OrderFormFocusTarget | ReadonlyArray<OrderFormFocusTarget>,
): Ref<TextInputInstance> {
  const api = use(OrderFormFocusContext);
  const unsub = useRef<(() => void) | null>(null);
  return (node: TextInputInstance | null) => {
    unsub.current?.();
    unsub.current = null;
    if (node === null || api === null) return;
    const targets = typeof target === "string" ? [target] : target;
    const offs = targets.map((one) =>
      api.register(one, () => {
        node.focus();
      }),
    );
    unsub.current = () => {
      for (const off of offs) off();
    };
  };
}
