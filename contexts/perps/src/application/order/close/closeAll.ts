/**
 * closeAll —— 「全部平仓」的平台中立纯核（命令载荷 + 计划映射 + 批量单载荷派生）。
 *
 * `CloseAllItem` = 一个待平开仓的命令载荷（position + 其 market）。
 * `buildClosePlans` = items → 市价平仓计划映射（纯函数）：全平 = 每仓 pct 100；
 * mid 取 allMids 全币种快照（非 per-coin assetCtx），跨币种全平不缺价；缺价币 mid=""
 * 透传，由下游 buildMarketCloseVars 守卫跳过（不臆造价格）。
 * `buildBulkCloseOrders` = plans → 按模式生成 reduce-only FrontendMarket / Gtc 单据，
 * 一次签名批量提交（见 headless `useCloseAllPositions` → `OrderSubmitter.submitBatch`），对齐
 * HL 官方 Close All（一个 order action 含 N 单）。
 *
 * 提交结果由 `closeAllReceipt` 分类成交易写回执（ADR-0311），两壳只呈现。
 */
import type { AllMids } from "@sigla/shared-kernel";

import {
  computeMarketLimitPrice,
  MARKET_ORDER_TIF,
  type MarketOrderTif,
  type Side,
  type TimeInForce,
} from "../../../domain/calculators/marketOrder";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { OrderBatch } from "../submit/OrderSubmitter";
import { buildMarketCloseVars, type MarketClosePlan } from "./marketClose";

/** 一个待全平开仓的命令载荷（apps/web Close All 弹窗 + 提交内核共用）。 */
export interface CloseAllItem {
  readonly position: Position;
  readonly market: PerpMarket;
}

/** 全部平仓模式；显式值贯穿壳、headless hook 与订单构造，避免用文案或布尔值猜语义。 */
export type CloseAllMode = "market" | "limitAtMid";

/** 一笔预定价的批量平仓单载荷（跨币批量单签用，喂 `OrderSubmitter.submitBatch`）。 */
export interface BulkCloseOrder {
  readonly market: PerpMarket;
  readonly side: Side;
  readonly size: string;
  /** Market 为 mid×(1±8%) 保护价；Limit at Mid 为 mid 的 HL 合法 round 价。 */
  readonly price: string;
  /** Market = FrontendMarket；Limit at Mid = Gtc。 */
  readonly tif: TimeInForce | MarketOrderTif;
  readonly reduceOnly: boolean;
}

/**
 * 把 close items 映射为市价平仓计划（纯函数）：全平 = 每仓 pct 100；
 * mid 按 coin 取 allMids 快照，缺价 → ""（下游 buildMarketCloseVars 守卫跳过）。
 */
export function buildClosePlans(
  items: ReadonlyArray<CloseAllItem>,
  mids: AllMids,
): MarketClosePlan[] {
  return items.map(({ position, market }) => ({
    position,
    market,
    pct: 100,
    mid: mids[market.coin] ?? "",
  }));
}

/**
 * 补齐 HIP-3 持仓的 mid：allMids 不带 `dex` 时只给第一个 perp DEX（"If not provided, then the first
 * perp dex is used"，https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions），
 * 主 DEX 快照里没有 `xyz:*`，Close All 会把 HIP-3 仓按缺价守卫静默跳过（SIGLA-1076）。
 * 只对**快照缺价的 HIP-3 DEX** 按 DEX 去重各取一次 `allMids(dex)` 合并；主 DEX coin 缺价照旧交给下游守卫。
 * 取价失败的 DEX 不合并——其仓位同样落到缺价守卫被跳过。
 */
export async function resolveCloseAllMids(
  items: ReadonlyArray<CloseAllItem>,
  mids: AllMids,
  fetchDexMids: (dex: string) => Promise<AllMids>,
): Promise<AllMids> {
  const missingDexes = new Set(
    items.flatMap(({ market }) =>
      market.perpDex !== null && mids[market.coin] === undefined ? [market.perpDex] : [],
    ),
  );
  if (missingDexes.size === 0) return mids;
  // 某个 DEX 取价失败只让该 DEX 的仓位走缺价守卫跳过，不拖垮整批（主 DEX 仓照平）。
  const fetched = await Promise.allSettled([...missingDexes].map((dex) => fetchDexMids(dex)));
  const merged: Record<string, string> = { ...mids };
  for (const result of fetched) {
    if (result.status === "fulfilled") Object.assign(merged, result.value);
  }
  return merged;
}

/**
 * items → 按模式预定价的批量平仓单载荷（纯函数）。
 * 复用 `buildClosePlans`（allMids 快照定 mid）+ `buildMarketCloseVars`（flat / 无价 / sub-lot
 * 守卫）。Market 用 mid×(1±8%) 保护价；Limit at Mid 用 mid 按平仓方向规整到合法 tick。
 * 被守卫跳过的仓（flat / 缺价 / sub-lot）自然不入结果——不臆造、不发空单。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
 */
export function buildBulkCloseOrders(
  items: ReadonlyArray<CloseAllItem>,
  mids: AllMids,
  mode: CloseAllMode = "market",
): BulkCloseOrder[] {
  return buildClosePlans(items, mids).flatMap((plan) => {
    if (plan.position.absSize.lt("1e-10")) return [];
    const vars = buildMarketCloseVars(plan);
    if (!vars || vars.kind !== "market") return [];
    return [
      {
        market: vars.market,
        side: vars.side,
        size: vars.size,
        price:
          mode === "market"
            ? computeMarketLimitPrice(vars.market, vars.side, vars.mid, vars.slippageBps)
            : // Limit at Mid 也会真挂上链 ⇒ 按平仓方向规整（ADR-0134 决策 1）。
              vars.market.roundToValidTick(vars.mid, vars.side),
        // SIGLA-255 裁决：市价档与其余市价路径同一出口（MARKET_ORDER_TIF），保留固定 8% 保护价。
        tif: mode === "market" ? MARKET_ORDER_TIF : ("Gtc" as const),
        reduceOnly: true,
      },
    ];
  });
}

/** 批量平仓单 → `OrderSubmitter.submitBatch` 入参（grouping "na"：逐单独立成败）。 */
export function toCloseAllBatch(orders: ReadonlyArray<BulkCloseOrder>): OrderBatch {
  return {
    grouping: "na",
    entries: orders.map(({ tif, ...order }) => ({ ...order, type: { kind: "limit", tif } })),
  };
}
