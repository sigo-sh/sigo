// HL `/info` 的请求权重（SIG-88 从 apps/bot 搬来：bot 的读层与 apps/execution 的写管线读口同一份计量口径）。

/**
 * HL REST 权重（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）：
 * 下列 info 权重 2，`userRole` 60，其余已文档化的 info 权重 20；列表类按返回条目另加权（每 20 条 / K 线每 60 根 +1）。
 * 每 IP 合计 1200 / 分钟。
 */
const LIGHT_INFO_TYPES: ReadonlySet<string> = new Set([
  "l2Book",
  "allMids",
  "clearinghouseState",
  "orderStatus",
  "spotClearinghouseState",
  "exchangeStatus",
]);
const PER_20_ITEMS_INFO_TYPES: ReadonlySet<string> = new Set([
  "recentTrades",
  "historicalOrders",
  "userFills",
  "userFillsByTime",
  "fundingHistory",
  "userFunding",
  "nonUserFundingUpdates",
  "twapHistory",
  "userTwapSliceFills",
  "userTwapSliceFillsByTime",
  "delegatorHistory",
  "delegatorRewards",
  "validatorStats",
]);

/** info 请求体的 `type`（拿不到为 undefined）。 */
export function hlInfoTypeOf(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null || !("type" in payload)) return undefined;
  return typeof payload.type === "string" ? payload.type : undefined;
}

/** 条目数整除（「每 N 条 +1」按满 N 条计）。计数是整数次数，不是金融值。 */
function perItems(response: unknown, every: number): number {
  const count = Array.isArray(response) ? response.length : 0;
  return (count - (count % every)) / every;
}

/** 一次上游 `/info` 请求的 HL 权重估算（供监控，不做限流决策）。 */
export function hlInfoWeight(payload: unknown, response: unknown): number {
  const type = hlInfoTypeOf(payload);
  if (type === undefined) return 20;
  if (LIGHT_INFO_TYPES.has(type)) return 2;
  if (type === "userRole") return 60;
  if (PER_20_ITEMS_INFO_TYPES.has(type)) return 20 + perItems(response, 20);
  if (type === "candleSnapshot") return 20 + perItems(response, 60);
  return 20;
}
