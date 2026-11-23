/**
 * usdcRouting — USDC 默认 Arbitrum route 按方向听 HL 未文档化 `/info` `usdcRouting`
 * （ADR-0145 决策 4，supersede ADR-0106 的 `isCctpFundingEnabled()` 静态开关）。
 *
 * 2026-09-26 官方站实测（`.scratch/multi-asset-funding/FINDINGS.md`）：
 *   mainnet `{"depositRoute":"cctp","withdrawalRoute":"bridge"}`
 *   testnet `{"depositRoute":"cctp","withdrawalRoute":"cctp"}`
 * 字面值只有两种：`"cctp"` 与 `"bridge"`（legacy）。读失败 / 未知值一律按 Legacy 兜底；
 * ADR-0106 的 mainnet 安全门已于 2026-10-02 解除；`isCctpFundingEnabled()` 留作 kill switch，
 * 关闭时即便读到 `"cctp"` 也按 Legacy 处理。
 */
import type { FundingRouteId } from "./FundingRoute";

/** `/info` `usdcRouting` 的原始 wire 形状；字段读不到时为 `null`。 */
export interface UsdcRoutingWire {
  readonly depositRoute: string | null;
  readonly withdrawalRoute: string | null;
}

/** 按方向裁定后的默认 route——两个方向可以不同。 */
export interface UsdcRouting {
  readonly depositRouteId: FundingRouteId;
  readonly withdrawalRouteId: FundingRouteId;
}

function toRouteId(wireValue: string | null, cctpFundingEnabled: boolean): FundingRouteId {
  // 未知值 / 读失败（null）一律按 Legacy；已知 wire 值只有 "cctp" 会被认作 CCTP，其余（含
  // 官方自己的 "bridge"）都落 legacy-bridge。
  const requestedCctp = wireValue === "cctp";
  return requestedCctp && cctpFundingEnabled ? "cctp" : "legacy-bridge";
}

/** 纯函数：wire 响应 + mainnet 安全门 → 按方向的默认 route。`wire` 为 `null` = 读失败。 */
export function resolveUsdcRouting(
  wire: UsdcRoutingWire | null,
  cctpFundingEnabled: boolean,
): UsdcRouting {
  return {
    depositRouteId: toRouteId(wire?.depositRoute ?? null, cctpFundingEnabled),
    withdrawalRouteId: toRouteId(wire?.withdrawalRoute ?? null, cctpFundingEnabled),
  };
}

/** 上游读还没回来 / 未注入时的安全占位——两个方向恒 Legacy。 */
export function defaultUsdcRouting(network: { isCctpFundingEnabled(): boolean }): UsdcRouting {
  return resolveUsdcRouting(null, network.isCctpFundingEnabled());
}
