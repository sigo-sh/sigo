/**
 * outcome 提交回执（SIGLA-1571）：runtime 为每次提交持有的一张回执——含递增 `submissionId`、
 * 提交时冻结的买卖方向 / Yes·No 侧、以及最新分类结果。对 unknown 的重查只更新同一张；可见性由
 * runtime 按当前草稿过滤后对外发布。
 */
import type { OutcomeSide } from "../../../domain/value-objects/OutcomeSide";
import type { Side } from "../../../infrastructure/OutcomeExchangeRepository";
import type { OutcomeOrderReceipt } from "../outcomeOrderFeedback";

/** 一张提交回执：store 状态，不是 `run()` / `recoverUnknownOrder()` 的一次性返回值。 */
export interface OutcomeSubmissionReceipt {
  /** 本 runtime 实例内递增；`unavailable` / 无 cloid 的提交也有。 */
  readonly submissionId: number;
  /** 提交瞬间冻结的买卖方向（可见性与重查主语都读它，不读当前草稿）。 */
  readonly side: Side;
  /** 提交瞬间冻结的 Yes / No 侧。 */
  readonly outcomeSide: OutcomeSide;
  /** 最新分类结果；重查只替换这一字段，`submissionId` / 主语不变。 */
  readonly receipt: OutcomeOrderReceipt;
}
