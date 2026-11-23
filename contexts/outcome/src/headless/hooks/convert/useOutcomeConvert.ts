/**
 * useOutcomeConvert（headless core）—— Split / Merge Outcome / Merge Question / Negate Outcome
 * 四个 Convert 写动作的 mutation（HL `userOutcome`，agent 签名）。
 *
 * 镜像 `useCloseOutcomePositions`：从壳搬回内核（ADR-0108 决策 7），**toast-free**，
 * exchange repository 只经这里、只被 `headless/actions/` 引用。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import type { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import { useOutcomeExchangeRepo } from "../order/useOutcomeExchangeRepo";

export interface SplitOutcomeVars {
  readonly market: OutcomeMarket;
  readonly amount: string;
}

export interface MergeOutcomeVars {
  readonly market: OutcomeMarket;
  readonly amount: string;
}

export interface MergeQuestionVars {
  readonly market: OutcomeMarket;
  readonly questionId: number;
  readonly amount: string;
}

export interface NegateOutcomeVars {
  readonly market: OutcomeMarket;
  readonly questionId: number;
  readonly amount: string;
}

export function useSplitOutcome() {
  const signer = useTradingSigner();
  const repo = useOutcomeExchangeRepo(signer);
  return useMutation<void, Error, SplitOutcomeVars>({
    mutationFn: async ({ market, amount }) => {
      if (!repo) throw new Error("useSplitOutcome: trading is not enabled");
      await repo.splitOutcome(market, amount);
    },
  });
}

export function useMergeOutcome() {
  const signer = useTradingSigner();
  const repo = useOutcomeExchangeRepo(signer);
  return useMutation<void, Error, MergeOutcomeVars>({
    mutationFn: async ({ market, amount }) => {
      if (!repo) throw new Error("useMergeOutcome: trading is not enabled");
      await repo.mergeOutcome(market, amount);
    },
  });
}

export function useMergeQuestion() {
  const signer = useTradingSigner();
  const repo = useOutcomeExchangeRepo(signer);
  return useMutation<void, Error, MergeQuestionVars>({
    mutationFn: async ({ market, questionId, amount }) => {
      if (!repo) throw new Error("useMergeQuestion: trading is not enabled");
      await repo.mergeQuestion(market, questionId, amount);
    },
  });
}

export function useNegateOutcome() {
  const signer = useTradingSigner();
  const repo = useOutcomeExchangeRepo(signer);
  return useMutation<void, Error, NegateOutcomeVars>({
    mutationFn: async ({ market, questionId, amount }) => {
      if (!repo) throw new Error("useNegateOutcome: trading is not enabled");
      await repo.negateOutcome(market, questionId, amount);
    },
  });
}
