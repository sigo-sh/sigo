import { createContext, useContext } from "react";

import type {
  OrderIntent,
  PerpsOrderReceipt,
} from "../../../application/order/submit/orderFeedback";
import type { ChaseOrderVars, PlaceOrderVars } from "../../../domain/value-objects/orderIntent";

/**
 * 壳测试的下单写口替身（只经 `@sigla/perps/testing` 出门）：成品写动作照常走门 / 裁决 / 确认 /
 * in-flight，只把「交给 OrderSubmitter / ChaseRunner」那一步换成这里，拿到票据产出的命令 vars
 * 并回喂一张回执。生产路径不注入（context 恒 null）。
 */
export interface PerpsOrderSubmissionStub {
  readonly submit: (vars: PlaceOrderVars, intent?: OrderIntent) => Promise<PerpsOrderReceipt>;
  readonly startChase?: (vars: ChaseOrderVars) => Promise<PerpsOrderReceipt>;
}

export const PerpsOrderSubmissionStubContext = createContext<PerpsOrderSubmissionStub | null>(null);

export function useOrderSubmissionStub(): PerpsOrderSubmissionStub | null {
  return useContext(PerpsOrderSubmissionStubContext);
}
