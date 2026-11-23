import type { TradeExecutionRuntime } from "../infrastructure/client/tradeExecutionRuntime";

/**
 * 测试用交易执行 runtime（ADR-0323 §5）：会话凭据恒为 ok、401 收口恒 cleared。HTTP 由测试自己的 fetch 替身接（`globalThis.fetch`），
 * 这里只负责 origin 与会话读取口，绑到 `tradeExecutionRuntimeSlot`。
 */
export function createTestTradeExecutionRuntime(
  origin = "https://execution.test",
): TradeExecutionRuntime {
  return {
    executionOrigin: () => origin,
    readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "test-token" }),
    settleRejectedSession: () => Promise.resolve("cleared"),
  };
}
