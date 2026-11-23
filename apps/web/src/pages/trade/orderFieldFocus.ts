/**
 * 下单表单字段聚焦注册表：各输入按内核发布的可聚焦字段（perps `OrderDraftIssueField` / spot
 * `SpotOrderIssueField` / outcome `price` · `size`）登记自己的 input，表单拿 `run()` 返回的提交尝试 `focus` 直接聚焦
 * （ADR-0107 Addendum B2）。该聚焦哪格由内核决定，壳只负责把格子找出来。
 */
import { createContext, useContext, type RefCallback } from "react";

import type { OrderDraftIssueField } from "@sigla/perps";
import type { SpotOrderIssueField } from "@sigla/spot";

/** 一张下单表单只挂一个市场的输入；两市场同名字段（price / size …）共用同一个键。 */
export type OrderFieldKey = OrderDraftIssueField | SpotOrderIssueField;

export interface OrderFieldFocusApi {
  readonly register: (field: OrderFieldKey, input: HTMLInputElement) => () => void;
  readonly focus: (field: OrderFieldKey | "form") => void;
}

export const OrderFieldFocusContext = createContext<OrderFieldFocusApi | null>(null);

export function createOrderFieldFocusApi(): OrderFieldFocusApi {
  const inputs = new Map<OrderFieldKey, HTMLInputElement>();
  return {
    register: (field, input) => {
      inputs.set(field, input);
      return () => {
        if (inputs.get(field) === input) inputs.delete(field);
      };
    },
    focus: (field) => {
      if (field !== "form") inputs.get(field)?.focus();
    },
  };
}

/**
 * 输入框登记：把返回值挂到 `inputRef`。表单外（如独立弹窗复用同一输入）时为 no-op。
 * 传数组 = 同一个输入承接多个字段（如随单 TP 触发价同时是区块级 `attachedTpsl` 与腿级 `attachedTp`）。
 */
export function useOrderFieldFocusRef(
  field: OrderFieldKey | ReadonlyArray<OrderFieldKey>,
): RefCallback<HTMLInputElement> | undefined {
  const api = useContext(OrderFieldFocusContext);
  if (api === null) return undefined;
  const fields = typeof field === "string" ? [field] : field;
  return (input) => {
    if (input === null) return undefined;
    const offs = fields.map((one) => api.register(one, input));
    return () => {
      for (const off of offs) off();
    };
  };
}

export function useOrderFieldFocus(): (field: OrderFieldKey | "form") => void {
  const api = useContext(OrderFieldFocusContext);
  return (field) => api?.focus(field);
}
