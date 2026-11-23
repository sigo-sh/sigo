// 交易写结果 → 触觉（SIGLA-641；ADR-0204 决策 2 起只认 `finality`）。
//
// 「这次成交了没有」是各交易 context 分类器已知的事实（回执信封的 `finality`），壳不再从 code 反推，
// 故 perps / spot / outcome / positions 共用这**一张**三档表。门挡下 / 作废 / 提交尝试被拦一律按
// `failed` 震（用户按了但没发出去）。
//
// 区块根落点：被 order-form / spot / outcome / positions 多个面消费（`screens/trade/AGENTS.md` 判据 2）。
import type { TradingWriteFinality } from "@sigla/account";

import { hapticError, hapticImpact, hapticSuccess } from "../../platform/haptics/haptics";

/**
 * 三档，对齐白名单表的三行（穷尽 `Record`：信封新增一档终局时 tsc 先炸）：
 * - `filled` 完全 / 部分成交 ⇒ Success / Confirm
 * - `working` 挂单 · 已受理 · chase 起跑 · TWAP running ⇒ Light impact（还没终结，不给成功的重量）
 * - `failed` 未发出 · 被拒 · 结果未知 ⇒ Error / Reject
 */
const HAPTIC_OF_FINALITY: Readonly<Record<TradingWriteFinality, () => void>> = {
  filled: hapticSuccess,
  working: hapticImpact,
  failed: () => hapticError(),
};

export function playWriteHaptic(finality: TradingWriteFinality): void {
  HAPTIC_OF_FINALITY[finality]();
}
