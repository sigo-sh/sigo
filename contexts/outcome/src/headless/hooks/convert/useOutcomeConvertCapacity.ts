/**
 * Convert（Split / Merge Outcome / Merge Question / Negate Outcome）的 MAX 回填读模型；
 * 到手预估走 `/shell` 的 `outcomeMergeProceedsOf`。
 * 公式归 `domain/calculators/outcomeConvertMax`（ADR-0009），壳只拿算好的值摆放、格式化。
 */
import BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import {
  outcomeMergeOutcomeMax,
  outcomeMergeQuestionMax,
} from "../../../domain/calculators/outcomeConvertMax";
import type { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import type { OutcomeQuestion } from "../../../domain/entities/OutcomeQuestion";
import { useOutcomeBalances } from "../useOutcomeBalances";

export interface OutcomeConvertCapacity {
  /** 余额首次加载中。 */
  readonly isLoading: boolean;
  /** Split MAX = 报价币（USDC/USDH）可用余额。 */
  readonly split: BigNumber;
  /** Merge Outcome MAX = Yes / No 可用份额较小者。 */
  readonly merge: BigNumber;
  /** Merge Question MAX（含 fallback 腿）；无 question → 0。 */
  readonly mergeQuestion: BigNumber;
  /** Negate MAX = 该 outcome 的可用 No 份额（question 适用性由壳按 question 身份判）。 */
  readonly negate: BigNumber;
}

const ZERO = new BigNumber(0);

/** 某 outcome 的四个 Convert 动作可用上限（读同一份余额：WS spotState + 60s 轮询兜底）。 */
export function useOutcomeConvertCapacity(input: {
  readonly market: OutcomeMarket;
  readonly question: OutcomeQuestion | undefined;
  readonly address: Address | undefined;
  readonly demand: MarketDataDemand;
}): OutcomeConvertCapacity {
  const { market, question } = input;
  const balances = useOutcomeBalances(input.address, input.demand);
  const yesAvailable = balances.sharesAvailable(market.tokenIdFor("yes"));
  const noAvailable = balances.sharesAvailable(market.tokenIdFor("no"));
  return {
    isLoading: balances.isLoading,
    split: balances.quoteAvailable(market.quoteToken),
    merge: outcomeMergeOutcomeMax(yesAvailable, noAvailable),
    mergeQuestion: question ? outcomeMergeQuestionMax(question, balances.sharesAvailable) : ZERO,
    negate: noAvailable,
  };
}
