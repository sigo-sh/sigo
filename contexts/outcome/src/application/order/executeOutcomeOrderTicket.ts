import type { UnresolvedAttemptLedger, UnresolvedWriteAttemptControl } from "@sigla/account";
import { runTrackedWrite, settleTradingWrite } from "@sigla/account/server";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import type {
  OutcomeExchangeRepository,
  PlaceOutcomeOrderResult,
  Side,
} from "../../infrastructure/OutcomeExchangeRepository";
import { resolveOutcomeMarketPrice, type OutcomePlaceOrderVars } from "./OutcomeOrderAssessment";
import {
  classifyOutcomeOrderReceipt,
  OUTCOME_WITHHELD_SUBMISSION,
  type OutcomeOrderReceipt,
  type OutcomeOrderTicketSubmitOutcome,
} from "./outcomeOrderFeedback";
import {
  outcomeTicketWriteTarget,
  outcomeUnresolvedControlOf,
  type OutcomeSigningWriter,
} from "./outcomeUnresolvedAttempt";
import { recoverOutcomeOrder, type OutcomeOrderAuthorityReader } from "./recoverOutcomeOrder";

/** 下单票 runtime 唯一的写侧依赖：提交、对未知单的显式重查、未决判定。 */
export interface OutcomeOrderExecutor {
  /**
   * 把已裁决的 vars 坍缩成一次写，返回交易写回执（ADR-0187）：离线 / 写口未就绪 / 抛错都折进回执，
   * 不向壳抛；回执不明按原 cloid 回读收敛，绝不重发；仍不明即登记该票据的未决写尝试（ADR-0204）。
   */
  readonly execute: (vars: OutcomePlaceOrderVars) => Promise<OutcomeOrderReceipt>;
  /**
   * 显式重查该票据（方向 × Yes/No）的未知单：只回读原 cloid，本入口永不重新下单；得出结论即解除
   * 未决写尝试。无可重查（写口 / 交易账户缺席、该票据无未决、未决但无 cloid）⇒ `withheld`。
   */
  readonly recheck: (
    side: Side,
    outcomeSide: OutcomeSide,
  ) => Promise<OutcomeOrderTicketSubmitOutcome>;
  /** 该票据上是否有未决写尝试（裁决据此锁成 `unresolvedAttempt`）。 */
  readonly isUnresolved: (side: Side, outcomeSide: OutcomeSide) => boolean;
  /**
   * 该票据未决写尝试的解除控制（壳的「我已核实」）。`outcomeSide` 现读：Yes/No 随草稿切换，
   * 命令落在调用当刻的票据上。
   */
  readonly unresolvedControl: (
    side: Side,
    outcomeSide: () => OutcomeSide,
  ) => UnresolvedWriteAttemptControl;
}

export interface CreateOutcomeOrderExecutorInput {
  /** 写口未装配（无签名者）即缺省：提交回 `notSent`，重查 `withheld`。 */
  readonly repo:
    | (Pick<OutcomeExchangeRepository, "submitOrder" | "resolveOrderAuthority"> &
        OutcomeSigningWriter)
    | undefined;
  /** 无交易账户即缺省：提交后的回读保留 unknown，显式重查 `withheld`。 */
  readonly readAuthority: OutcomeOrderAuthorityReader | undefined;
  readonly market: OutcomeMarket;
  /** 设备侧在线判据（ADR-0187 决策 5）：离线不调写口，直接回 `notSent`。 */
  readonly isOnline: () => boolean;
  /** 当前会话的未决写尝试（ADR-0204 决策 3）；缺省 = 不登记、恒不锁。 */
  readonly unresolved?: UnresolvedAttemptLedger;
}

const UNKNOWN_AUTHORITY: OutcomeOrderAuthorityReader = () => Promise.resolve({ status: "unknown" });

export function createOutcomeOrderExecutor(
  input: CreateOutcomeOrderExecutorInput,
): OutcomeOrderExecutor {
  const { repo, readAuthority, market, unresolved } = input;
  const settle = (
    writer: NonNullable<CreateOutcomeOrderExecutorInput["repo"]>,
    result: PlaceOutcomeOrderResult,
    read: OutcomeOrderAuthorityReader,
  ) =>
    recoverOutcomeOrder(result, read, (cloid, authority) =>
      writer.resolveOrderAuthority(cloid, authority),
    );
  return {
    // market 单按滑点换算限价，照官方发 `FrontendMarket`（IOC 语义；ADR-0107 §3、SIGLA-1081）。
    // 提交内的有界回读仍未收敛才登记（带原 cloid）；不传 `readBack`——解除只走显式重查，它与直接
    // 受理走同一条受理收尾（清草稿），后台静默解锁会让表单留着同一笔、再点一次就是重复下单。
    execute: (vars) => {
      const order = { side: vars.side, outcomeSide: vars.outcomeSide };
      return runTrackedWrite({
        isOnline: input.isOnline,
        writer: repo,
        submit: async (writer) =>
          settle(
            writer,
            await writer.submitOrder(vars.market, {
              side: vars.side,
              outcomeSide: vars.outcomeSide,
              size: vars.size,
              price:
                vars.kind === "limit"
                  ? vars.price
                  : resolveOutcomeMarketPrice(vars.market, vars.mid, vars.side, vars.slippageBps),
              tif: vars.kind === "limit" ? vars.tif : "FrontendMarket",
            }),
            readAuthority ?? UNKNOWN_AUTHORITY,
          ),
        classify: (settlement) => classifyOutcomeOrderReceipt(order, settlement),
        ...(unresolved
          ? {
              unresolved: {
                ledger: unresolved,
                target: outcomeTicketWriteTarget(market, vars.outcomeSide, vars.side),
              },
            }
          : {}),
        cloidsOf: (result) => [result.cloid],
      });
    },
    // 重查带原提交主语（side × outcomeSide）：收敛为 resting / filled 时文案仍有 Yes/No（SIGLA-1571）。
    // 只读账本里最新一次尝试的原 cloid；得出结论按 cloid 结案——迟到的旧回读不会解除同一目标上
    // 后来又登记的另一次未决。
    recheck: async (side, outcomeSide) => {
      const cloid = unresolved?.latestCloid(outcomeTicketWriteTarget(market, outcomeSide, side));
      if (!repo || !readAuthority || !unresolved || cloid === undefined) {
        return OUTCOME_WITHHELD_SUBMISSION;
      }
      const submission = await settleTradingWrite(repo, () =>
        settle(repo, { cloid, status: "unknown" }, readAuthority),
      );
      const receipt = classifyOutcomeOrderReceipt({ side, outcomeSide }, submission);
      if (receipt.status !== "unknown") unresolved.concludeCloid(cloid);
      return receipt;
    },
    isUnresolved: (side, outcomeSide) =>
      unresolved?.isUnresolved(outcomeTicketWriteTarget(market, outcomeSide, side)) ?? false,
    unresolvedControl: (side, outcomeSide) =>
      outcomeUnresolvedControlOf(unresolved, () => [
        outcomeTicketWriteTarget(market, outcomeSide(), side),
      ]),
  };
}
