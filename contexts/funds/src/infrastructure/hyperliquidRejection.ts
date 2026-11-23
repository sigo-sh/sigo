/**
 * hyperliquidRejection — 「HL 是否明确答复过这一笔」的单一判据（提现落地口径分类与划转报错共用）。
 *
 * （不用 `instanceof ApiRequestError`：`packages/shared-kernel/src/hl-acl/types.ts` 明写下游
 * context 的发布契约不依赖 nktkas SDK 类型，SDK 形状转换收敛在 `createExchangeClient` 单点。）
 */
import { hasHyperliquidResponseBody } from "@sigla/shared-kernel";

/**
 * HL 明确拒绝时的原文（SDK 把 HL 回包的错误串放进 `message`）；其余失败一律 `null`。
 *
 * 只放行这一档：签名 / 钱包 / 传输层的自由文本可能带 Authorization、签名或完整 request body，
 * 壳拿到 `null` 应退回本地化的稳定摘要（mobile `fundingWriteErrorSummary`）。
 */
export function hyperliquidRejectionMessage(error: unknown): string | null {
  // 写路径经 `dispatchUserSignedWrite` / `WithdrawWriteError` 包了一层：HL 的回包挂在 `cause` 上，不拆开就把 HL 原文丢了。
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth += 1) {
    if (hasHyperliquidResponseBody(current)) return current.message === "" ? null : current.message;
    current = current.cause;
  }
  return null;
}
