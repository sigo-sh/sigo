/**
 * useCancelOutcomeOrder（headless core）—— 撤一笔 outcome 挂单（HL `cancel`，agent 签名）。
 *
 * 补上 outcome 此前缺的那一半：撤单**有 pending、有结果反馈**（与现货同因，见 SIGLA-448/449；
 * 永续一直有，outcome 是 fire-and-forget）。**toast-free**（ADR-0049 决策 5）：只发起签名 +
 * mutation，反馈经 `callbacks` 注入。
 *
 * 不乐观移除：成功后靠账户活动的下一帧把该行自然移除；pending 期间由调用方置灰该行。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import type { TradingSigner } from "@sigla/account";

import type { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../../domain/value-objects/OutcomeSide";
import { useOutcomeExchangeRepo } from "./useOutcomeExchangeRepo";

export interface CancelOutcomeOrderVars {
  readonly market: OutcomeMarket;
  readonly outcomeSide: OutcomeSide;
  readonly oid: number;
}

/** 撤单反馈回调（toast-free 内核）；`reason` = HL 协议原因，壳不去嗅探 error 形状。 */
export interface CancelOutcomeOrderCallbacks {
  readonly onSuccess?: () => void;
  readonly onError?: (error: Error, reason: string) => void;
}

export function useCancelOutcomeOrder(
  signer: TradingSigner | undefined,
  callbacks?: CancelOutcomeOrderCallbacks,
) {
  const repo = useOutcomeExchangeRepo(signer);
  return useMutation<void, Error, CancelOutcomeOrderVars>({
    mutationFn: async (vars) => {
      if (!repo) throw new Error("useCancelOutcomeOrder: trading is not enabled");
      await repo.cancelOrder(vars.market, vars.outcomeSide, vars.oid);
    },
    onSuccess: () => callbacks?.onSuccess?.(),
    onError: (error) => callbacks?.onError?.(error, error.message),
  });
}
