import { settleTradingWrite } from "@sigla/account/server";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import type {
  OutcomeExchangeRepository,
  PlaceOutcomeOrderResult,
} from "../../infrastructure/OutcomeExchangeRepository";
import { OUTCOME_MARKET_SLIPPAGE_BPS, resolveOutcomeMarketPrice } from "./OutcomeOrderAssessment";
import {
  classifyOutcomeCloseReceipt,
  type OutcomeCloseEntry,
  type OutcomeCloseReceipt,
} from "./outcomeOrderFeedback";
import {
  outcomePositionWriteTarget,
  trackUnresolvedCloseLeg,
  type OutcomeCloseUnresolvedTracking,
  type OutcomeSigningWriter,
} from "./outcomeUnresolvedAttempt";

export interface OutcomeClosePlan {
  readonly market: OutcomeMarket;
  readonly outcomeSide: OutcomeSide;
  readonly size: string;
  readonly mid: string;
}

interface OutcomeOrderSubmitter
  extends OutcomeSigningWriter, Pick<OutcomeExchangeRepository, "resolveOrderAuthority"> {
  readonly submitOrder: (
    market: OutcomeMarket,
    params: {
      readonly side: "sell";
      readonly outcomeSide: OutcomeSide;
      readonly size: string;
      readonly price: string;
      readonly tif: "FrontendMarket";
    },
  ) => Promise<PlaceOutcomeOrderResult>;
}

export interface CloseOutcomePositionsInput {
  /** 写口未装配（无签名者）即缺省 ⇒ `notSent`，不发请求。 */
  readonly submitter: OutcomeOrderSubmitter | undefined;
  /** 设备侧在线判据（ADR-0187 决策 5）：离线不调写口。 */
  readonly isOnline: () => boolean;
  /** 全部平仓（多计划）或行内 Market 平仓（单计划）：只决定回执 code。 */
  readonly entry: Extract<OutcomeCloseEntry, "all" | "row">;
  /** 未决写尝试（ADR-0204）：结果不明的腿按持仓登记、后台回读解除；缺省 = 不登记。 */
  readonly unresolved?: OutcomeCloseUnresolvedTracking;
}

/** 逐笔市价平仓（FrontendMarket 卖出），汇总成一张平仓回执（ADR-0187）；异常不向壳抛。 */
export async function closeOutcomePositions(
  input: CloseOutcomePositionsInput,
  plans: ReadonlyArray<OutcomeClosePlan>,
): Promise<OutcomeCloseReceipt> {
  const { submitter, entry } = input;
  if (!input.isOnline()) return classifyOutcomeCloseReceipt(entry, { kind: "offline" });
  if (!submitter) return classifyOutcomeCloseReceipt(entry, { kind: "unavailable" });
  const legs = [];
  for (const plan of plans) {
    const leg = await settleTradingWrite(submitter, () =>
      submitter.submitOrder(plan.market, {
        side: "sell",
        outcomeSide: plan.outcomeSide,
        size: plan.size,
        price: resolveOutcomeMarketPrice(
          plan.market,
          plan.mid,
          "sell",
          OUTCOME_MARKET_SLIPPAGE_BPS,
        ),
        tif: "FrontendMarket",
      }),
    );
    if (input.unresolved !== undefined) {
      trackUnresolvedCloseLeg(
        input.unresolved,
        submitter,
        outcomePositionWriteTarget(plan.market, plan.outcomeSide),
        leg,
      );
    }
    legs.push(leg);
  }
  return classifyOutcomeCloseReceipt(entry, { kind: "legs", legs });
}
