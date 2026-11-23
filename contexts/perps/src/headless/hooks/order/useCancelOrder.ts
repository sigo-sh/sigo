/**
 * useCancelOrder — 撤单（按 oid），完成后回读 openOrders（失败也刷 HL 权威）。
 */
import { useTradingSigner } from "@sigla/account";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpsMutation } from "./usePerpsMutation";

export interface CancelVars {
  readonly market: PerpMarket;
  readonly oid: number;
}

export function useCancelOrder() {
  const signer = useTradingSigner();
  return usePerpsMutation<CancelVars>(signer, {
    run: (repo, v) => repo.cancelOrder(v.market, v.oid),
    refreshOnSettled: ["openOrders"],
  });
}
