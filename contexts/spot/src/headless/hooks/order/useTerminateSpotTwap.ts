/**
 * useTerminateSpotTwap（headless core）— 终止运行中的现货 TWAP（HL `twapCancel`，agent 签名）。
 *
 * **toast-free 平台中立内核**（ADR-0049 决策5 shell-binding-over-headless-core）：只发起签名 +
 * mutation，反馈经 `callbacks` 注入（web 绑 sonner、mobile 绑原生 toast）。
 * **不乐观移除**：成功后靠 `twapStates` WS 下一帧把该行自然移除；pending 期间调用方置灰该行。
 * 终止用的 asset identity 与提交时同源（`10000 + SpotMarket.assetIndex`）+ 权威 `twapId`。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotExchangeRepo } from "./useSpotExchangeRepo";

export interface TerminateSpotTwapVars {
  readonly market: SpotMarket;
  readonly twapId: number;
}

/**
 * 终止反馈回调（toast-free 内核，各壳注入自己的反馈绑定）。
 * `reason` = HL 的协议原因（取不到时为空串）——由内核提取，壳只消费这个闭合入参，
 * 不去嗅探 error 的 name/code/message（`wallet-error-shape` lint 规则）。
 */
export interface TerminateSpotTwapCallbacks {
  readonly onSuccess?: () => void;
  readonly onError?: (error: Error, reason: string) => void;
}

export function useTerminateSpotTwap(callbacks?: TerminateSpotTwapCallbacks) {
  const signer = useTradingSigner();
  const repo = useSpotExchangeRepo(signer);
  return useMutation<void, Error, TerminateSpotTwapVars>({
    mutationFn: async (vars) => {
      if (!repo) throw new Error("useTerminateSpotTwap: trading is not enabled");
      await repo.terminateTwap(vars.market, vars.twapId);
    },
    onSuccess: () => callbacks?.onSuccess?.(),
    onError: (error) => callbacks?.onError?.(error, error.message),
  });
}
