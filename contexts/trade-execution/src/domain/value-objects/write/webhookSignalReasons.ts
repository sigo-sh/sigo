import type { WriteApprovalReason } from "../../calculators/write/writePolicyGate";

// webhook 交易闸的理由码（ADR-0305 §6，SIGLA-2445）：三条确定性校验 + 非 HL venue。零运行时依赖：两壳的审批卡头（`.` 门）与策略闸共用。

export const WEBHOOK_SIGNAL_REASONS = [
  /** 来件没有 `action`：无从判方向。 */
  "webhook_action_missing",
  /** 写意图方向与来件 `action` 不一致（含 close 下开仓、撤单 / 调保证金这类没有方向的写配 buy / sell）。 */
  "webhook_action_mismatch",
  /** 来件 `ticker` 规范化不出，或与意图的币对不上。 */
  "webhook_ticker_mismatch",
  /** 来件 `price` 偏离当前 mark 超过交易策略的价格保护。 */
  "webhook_price_deviation",
  /** 不是 HL 的写：一致性规则没定义，一律人审。 */
  "webhook_venue_unsupported",
] as const satisfies readonly WriteApprovalReason[];
export type WebhookSignalReason = (typeof WEBHOOK_SIGNAL_REASONS)[number];
