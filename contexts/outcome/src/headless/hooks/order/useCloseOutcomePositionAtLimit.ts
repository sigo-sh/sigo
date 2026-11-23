/**
 * useCloseOutcomePositionAtLimit（headless core）—— 行内 Limit 平仓单提交（agent 签名，SIGLA-1454）。
 *
 * 镜像 {@link useCloseOutcomePositions} 的分工：exchange repository 只准被折叠工厂与本 context 的
 * `headless/actions/` 引用；**toast-free**——结果是平仓回执（ADR-0187），文案与渲染通道归壳。⚠️ 签名活路径——testnet QA 跑通
 * 方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import { closeOutcomePositionAtLimit } from "../../../application/order/closeOutcomePositionAtLimit";
import type { OutcomeLimitOrderVars } from "../../../application/order/OutcomeOrderAssessment";
import type { OutcomeCloseReceipt } from "../../../application/order/outcomeOrderFeedback";
import { useOutcomeRuntime } from "../../providers/outcomeRuntimeSlot";
import { useOutcomeCloseUnresolvedTracking } from "./useOutcomeCloseUnresolvedTracking";
import { useOutcomeExchangeRepo } from "./useOutcomeExchangeRepo";

export function useCloseOutcomePositionAtLimit() {
  const signer = useTradingSigner();
  const repo = useOutcomeExchangeRepo(signer);
  const { isOnline } = useOutcomeRuntime();
  const unresolved = useOutcomeCloseUnresolvedTracking(signer);
  return useMutation<OutcomeCloseReceipt, Error, OutcomeLimitOrderVars>({
    mutationFn: (vars) =>
      closeOutcomePositionAtLimit({ submitter: repo, isOnline, unresolved }, vars),
  });
}
