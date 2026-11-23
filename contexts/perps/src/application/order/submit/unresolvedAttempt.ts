/**
 * perps 接入「未决写尝试」（ADR-0204 决策 3 / ADR-0215）：只持有写目标规则与壳侧解除控制。
 *
 * 原语（带身份的尝试、登记 / 结案 / 按会话与账户隔离）与编排（`runTrackedWrite`）归 account；
 * perps 只定义写目标：票据 = 市场 × 方向；持仓行内动作（平仓 / 限价平仓 / 反手）= 该持仓。
 * 解除时机：持仓写目标由 `OrderSubmitter.reconcile` 后台回读、Chase 孤儿腿看守（按 cloid）提供；
 * 票据写目标（下单票 / 快捷单）不后台解锁，只走显式重查（`recheckOrderForReceipt`）或「我已核实」——
 * 表单还留着同一笔，后台静默解锁再点一次就是重复下单（ADR-0204 修订）。
 */
import type { UnresolvedAttemptTracking, UnresolvedWriteAttemptControl } from "@sigla/account";

import type { OrderSide } from "../../../domain/value-objects/orderDraftTypes";

const TICKET_TARGET_PREFIX = "perps:ticket:";

/** 票据写目标：同市场同方向共用一把锁，反方向互不影响。 */
export function ticketWriteTarget(coin: string, side: OrderSide): string {
  return `${TICKET_TARGET_PREFIX}${coin}:${side}`;
}

/** 是否票据写目标（下单票 / 快捷单）：它背后有可原样再交的草稿，不许后台静默解锁。 */
export function isTicketWriteTarget(target: string): boolean {
  return target.startsWith(TICKET_TARGET_PREFIX);
}

/** 持仓写目标：平仓 / 限价平仓 / Chase 平仓 / 反手共用一把锁（单向持仓，一个 coin 一个仓）。 */
export function positionWriteTarget(coin: string): string {
  return `perps:position:${coin}`;
}

/**
 * 写入口发给壳的解除控制：锁态随账本现读，「我已核实」即对本写目标 `resolve`。写目标规则不出
 * context——壳只拿控制，不拿 key。无目标（尚无可写持仓 / 草稿不可提交 / 未接账本）恒不锁、命令空转。
 */
export function unresolvedControlOf(
  tracking: UnresolvedAttemptTracking | undefined,
): UnresolvedWriteAttemptControl {
  return {
    isUnresolved: tracking?.ledger.isUnresolved(tracking.target) ?? false,
    register: () => {
      tracking?.ledger.register(tracking.target);
    },
    resolve: () => tracking?.ledger.resolve(tracking.target),
  };
}
