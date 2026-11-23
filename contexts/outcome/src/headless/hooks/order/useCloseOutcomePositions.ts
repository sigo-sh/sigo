/**
 * useCloseOutcomePositions（headless core）—— 批量平掉 outcome 持仓（agent 签名）。
 *
 * 从壳搬回内核（ADR-0108 决策 7）：exchange repository 只准被折叠工厂与各 context 的
 * `headless/actions/` 引用，壳里不再出现 `useOutcomeExchangeRepo`。**toast-free**——
 * 结果是平仓回执（ADR-0187），文案与渲染通道归壳；编排本身仍是纯 command `closeOutcomePositions`。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import {
  closeOutcomePositions,
  type CloseOutcomePositionsInput,
  type OutcomeClosePlan,
} from "../../../application/order/closeOutcomePositions";
import type { OutcomeCloseReceipt } from "../../../application/order/outcomeOrderFeedback";
import { useOutcomeRuntime } from "../../providers/outcomeRuntimeSlot";
import { useOutcomeCloseUnresolvedTracking } from "./useOutcomeCloseUnresolvedTracking";
import { useOutcomeExchangeRepo } from "./useOutcomeExchangeRepo";

export function useCloseOutcomePositions(entry: CloseOutcomePositionsInput["entry"]) {
  const signer = useTradingSigner();
  const repo = useOutcomeExchangeRepo(signer);
  const { isOnline } = useOutcomeRuntime();
  const unresolved = useOutcomeCloseUnresolvedTracking(signer);
  return useMutation<OutcomeCloseReceipt, Error, ReadonlyArray<OutcomeClosePlan>>({
    mutationFn: (plans) =>
      closeOutcomePositions({ submitter: repo, isOnline, entry, unresolved }, plans),
  });
}
