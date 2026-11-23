/**
 * useTerminateTwap（headless core）— 终止运行中的 TWAP（HL `twapCancel`，agent 签名）。
 *
 * **toast-free 平台中立内核**（ADR-0049 决策5 shell-binding-over-headless-core）：只发起签名 +
 * mutation，反馈经 `callbacks`（onSuccess/onError）注入——各壳绑各自原语（web 绑 sonner toast、
 * mobile 绑原生 toast）。**不乐观移除**：成功后靠 twapStates WS 下一帧把该行自然移除
 * （见 CONTEXT「TWAP 列表读模型」）；pending 期间调用方置灰该行 Terminate 按钮。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useTradingSigner } from "@sigla/account";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpsMutation } from "./usePerpsMutation";

export interface TerminateTwapVars {
  readonly market: PerpMarket;
  readonly twapId: number;
}

/** 终止 TWAP 反馈回调（toast-free 内核，各壳注入自己的反馈绑定）。 */
export interface TerminateTwapCallbacks {
  readonly onSuccess?: () => void;
  readonly onError?: (err: Error) => void;
}

export function useTerminateTwap(callbacks?: TerminateTwapCallbacks) {
  const signer = useTradingSigner();
  // 不 invalidate：成功后靠 twapStates WS 下一帧自然移除该行（不乐观移除）。
  return usePerpsMutation<TerminateTwapVars>(signer, {
    run: (repo, v) => repo.terminateTwap(v.market, v.twapId),
    onSuccess: () => callbacks?.onSuccess?.(),
    onError: (err) => callbacks?.onError?.(err),
  });
}
