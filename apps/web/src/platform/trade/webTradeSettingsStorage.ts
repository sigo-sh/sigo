import type { TradeSettingsStorage } from "@sigla/trade-settings";

/** Web 壳的交易偏好 storage adapter；异常恢复统一由 trade-settings module 处理。 */
export const webTradeSettingsStorage: TradeSettingsStorage = {
  getItem: (name) => globalThis.localStorage.getItem(name),
  setItem: (name, value) => globalThis.localStorage.setItem(name, value),
  removeItem: (name) => globalThis.localStorage.removeItem(name),
};

/** SIGLA-1083 前交易页四条分隔柄各写各的 LS 键；尺寸已收进 trade-settings store，旧值作废。 */
const LEGACY_TRADE_LAYOUT_KEYS = [
  "chartHeight-v1",
  "tradeFormWidth-v1",
  "tradeFormHeight-v3",
  "tradeMarketWidth-v1",
] as const;

/** 启动时清掉不再读取的旧布局键，免得残留在用户 LS 里。 */
export function dropLegacyTradeLayoutKeys(): void {
  try {
    for (const key of LEGACY_TRADE_LAYOUT_KEYS) globalThis.localStorage.removeItem(key);
  } catch {
    // storage 被禁用时无残留可清。
  }
}
