/**
 * spot 接入「未决写尝试」（ADR-0204 决策 3 / ADR-0215）：只持有写目标规则与壳侧解除控制。
 *
 * 原语（带身份的尝试、登记 / 结案 / 按会话与账户隔离）与编排（`runTrackedWrite`）归 account；
 * spot 只定义写目标：票据 = 市场 × 方向（现货下单面板只有开仓买 / 卖，无持仓行内动作）。
 * 解除时机：票据只走显式重查（`createSpotTicketExecutor().recheck`，按原 cloid 跑
 * `recoverSpotTicket`）或「我已核实」——后台静默解锁会让表单留着同一笔、再点一次就是重复下单
 * （ADR-0204 修订）；Chase 孤儿腿由看守按 cloid 结案。
 */
import type { UnresolvedAttemptLedger, UnresolvedWriteAttemptControl } from "@sigla/account";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { Side } from "../../infrastructure/SpotExchangeRepository";

/** 票据写目标：同市场同方向共用一把锁，反方向互不影响。按 `wsCoin`（`@<index>` / `PURR/USDC`）键，与票据身份同源。 */
export function spotTicketWriteTarget(market: Pick<SpotMarket, "wsCoin">, side: Side): string {
  return `spot:ticket:${market.wsCoin}:${side}`;
}

/**
 * 写入口发给壳的解除控制：锁态随账本现读，「我已核实」即对本写目标 `resolve`。写目标规则不出
 * context——壳只拿控制，不拿 key。未接账本恒不锁、命令空转。
 */
export function spotUnresolvedControlOf(
  ledger: UnresolvedAttemptLedger | undefined,
  target: string,
): UnresolvedWriteAttemptControl {
  return {
    isUnresolved: ledger?.isUnresolved(target) ?? false,
    register: () => {
      ledger?.register(target);
    },
    resolve: () => ledger?.resolve(target),
  };
}
