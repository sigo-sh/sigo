/**
 * useCancelSpotOrder（headless core）—— 撤一笔现货挂单（HL `cancel`，agent 签名）。
 *
 * 补上现货此前缺的那一半：撤单**有 pending、有结果反馈**（永续一直有，现货点下去不知道
 * 有没有发出去，SIGLA-448）。**toast-free**（ADR-0049 决策 5）：只发起签名 + mutation，
 * 反馈经 `callbacks` 注入，各壳绑自己的通道。
 *
 * **不乐观移除**：成功后靠 openOrders 的 WS 下一帧把该行自然移除（与 `useTerminateSpotTwap`
 * 同口径）；pending 期间由调用方置灰该行。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import type { TradingSigner } from "@sigla/account";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotExchangeRepo } from "./useSpotExchangeRepo";

export interface CancelSpotOrderVars {
  readonly market: SpotMarket;
  readonly oid: number;
}

/** 撤单反馈回调（toast-free 内核）；`reason` = HL 协议原因，壳不去嗅探 error 形状。 */
export interface CancelSpotOrderCallbacks {
  readonly onSuccess?: () => void;
  readonly onError?: (error: Error, reason: string) => void;
}

export function useCancelSpotOrder(
  signer: TradingSigner | undefined,
  callbacks?: CancelSpotOrderCallbacks,
) {
  const repo = useSpotExchangeRepo(signer);
  return useMutation<void, Error, CancelSpotOrderVars>({
    mutationFn: async (vars) => {
      if (!repo) throw new Error("useCancelSpotOrder: trading is not enabled");
      await repo.cancelOrder(vars.market, vars.oid);
    },
    onSuccess: () => callbacks?.onSuccess?.(),
    onError: (error) => callbacks?.onError?.(error, error.message),
  });
}
