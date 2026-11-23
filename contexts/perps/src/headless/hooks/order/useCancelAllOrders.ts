/**
 * useCancelAllOrders — 批量撤单（单次签名），完成后回读 openOrders。
 * 入参为已筛选好的 cancel specs（见 openOrdersSelectors.toCancelSpecs）。
 */
import { useTradingSigner } from "@sigla/account";

import type { CancelSpec } from "../../../application/order/modify/openOrdersSelectors";
import { usePerpsMutation } from "./usePerpsMutation";

export interface CancelAllVars {
  readonly specs: ReadonlyArray<CancelSpec>;
}

export function useCancelAllOrders() {
  const signer = useTradingSigner();
  return usePerpsMutation<CancelAllVars>(signer, {
    run: (repo, v) => repo.cancelOrders(v.specs),
    refreshOnSettled: ["openOrders"],
  });
}
