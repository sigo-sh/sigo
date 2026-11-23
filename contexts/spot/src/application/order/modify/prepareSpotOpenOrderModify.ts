/**
 * prepareSpotOpenOrderModify —— spot Open Order 改单（Edit Order）的纯计划器（SIGLA-1238）。
 *
 * 镜像 perps `prepareOpenOrderModify` 的 ready / noop / blocked 形状，但各自拥有（`@sigla/spot`
 * 不依赖 `@sigla/perps`）。入参是 price / size 两格的编辑草稿（缺省的格 = 不改、沿用原值），
 * 出参**一份** HL `modify` order body：两格同时改也只发一次（modify 是撤旧挂新、换新 oid）。
 *
 * spot 挂单只有 limit（含 Scale / Chase 腿），`r` 恒 false；非 limit 订单类型、Chase 腿、
 * 线上帧没带 tif（或 tif 不是可回传的 limit TIF）一律 blocked，**不猜 Gtc**——否则会把 ALO 单
 * 静默改成 GTC。`a = 10000 + spot index`，`p` 按 spot 规则规整（≤ 8 − szDecimals 位小数 + 5 位
 * 有效数字，buy floor / sell ceil，ADR-0134），`s` 按 szDecimals 取 lot 并防 sub-lot 归零。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
 */
import type BigNumber from "bignumber.js";

import { safeBN, type Cloid } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import type { SpotOpenOrder } from "../../../domain/entities/SpotOpenOrder";

/** HL spot asset index 偏移（spot universe 从 10000 起）。 */
const SPOT_ASSET_OFFSET = 10000;

export type SpotModifyLimitTif = "Gtc" | "Ioc" | "Alo" | "FrontendMarket";

/** HL `modify` 的 order body（spot limit）；顶层 `a:true` always_place 归 repo 唯一提交点。 */
export interface SpotModifyOrder {
  readonly a: number;
  readonly b: boolean;
  readonly p: string;
  readonly s: string;
  readonly r: false;
  readonly t: { readonly limit: { readonly tif: SpotModifyLimitTif } };
  readonly c?: Cloid;
}

export type SpotOpenOrderModifyField = "price" | "size";

export type SpotOpenOrderModifyPlan =
  | {
      readonly status: "ready";
      readonly oid: number;
      readonly order: SpotModifyOrder;
      /** 该格规整后是否与原值不同。 */
      readonly priceChanged: boolean;
      readonly sizeChanged: boolean;
      /** 将要提交那份 body 的 Order Value（`p × s`，报价币）。 */
      readonly notional: BigNumber;
    }
  | { readonly status: "noop" }
  | {
      readonly status: "blocked";
      readonly reason: "unsupportedOrderType" | "unsupportedTif" | "invalidInput";
    };

export interface PrepareSpotOpenOrderModifyInput {
  readonly order: SpotOpenOrder;
  readonly market: SpotMarket;
  /**
   * 各格编辑框原始文本；缺省的格 = 不改、沿用原值。本函数负责 safeBN / 归一化，
   * caller 不得预先当作 HL 价格/数量。
   */
  readonly edits: Readonly<Partial<Record<SpotOpenOrderModifyField, string>>>;
}

/** HL 原始 TIF → modify body 支持的 limit TIF；缺省 / null / 不可回传的 TIF 回 null。 */
function normalizeTif(tif: SpotOpenOrder["tif"]): SpotModifyLimitTif | null {
  if (tif === "Gtc" || tif === "Ioc" || tif === "Alo" || tif === "FrontendMarket") return tif;
  return null;
}

/**
 * 这笔挂单本身能不能改单（与草稿无关）：不可改 ⇒ 阻断原因，可改 ⇒ null。
 * 计划器与壳的铅笔入口共用这一份判据——不可改的行**不渲染铅笔**（不留点不动的假入口，SIGLA-195 口径）。
 */
export function spotOpenOrderModifyBlocker(
  order: SpotOpenOrder,
): "unsupportedOrderType" | "unsupportedTif" | null {
  // Chase 腿官方不提供 Modify（撤腿即终止会话）；非 limit 类型不硬改。
  if (order.isChaseLeg || order.orderType !== "Limit") return "unsupportedOrderType";
  return normalizeTif(order.tif) === null ? "unsupportedTif" : null;
}

export function prepareSpotOpenOrderModify(
  input: PrepareSpotOpenOrderModifyInput,
): SpotOpenOrderModifyPlan {
  const { order, market, edits } = input;

  const blocker = spotOpenOrderModifyBlocker(order);
  if (blocker !== null) return { status: "blocked", reason: blocker };
  const tif = normalizeTif(order.tif);
  if (tif === null) return { status: "blocked", reason: "unsupportedTif" };

  // 原价 / 原量来自 HL，本就是合法 tick / lot，规整对它们是恒等变换；noop 比较两端同门同 side。
  const keptPrice = market.roundToValidTick(order.limitPrice, order.side);
  const keptSize = market.roundSizeToLot(order.size);
  if (safeBN(keptPrice).lte(0) || keptSize.lte(0)) {
    return { status: "blocked", reason: "invalidInput" };
  }

  let nextPrice = keptPrice;
  if (edits.price !== undefined) {
    const nextBN = safeBN(edits.price);
    if (nextBN.lte(0)) return { status: "blocked", reason: "invalidInput" };
    nextPrice = market.roundToValidTick(nextBN, order.side);
    if (safeBN(nextPrice).lte(0)) return { status: "blocked", reason: "invalidInput" };
  }

  let nextSize = keptSize;
  if (edits.size !== undefined) {
    nextSize = market.roundSizeToLot(edits.size);
    if (nextSize.lte(0)) return { status: "blocked", reason: "invalidInput" };
  }

  const priceChanged = edits.price !== undefined && !safeBN(nextPrice).eq(safeBN(keptPrice));
  const sizeChanged = edits.size !== undefined && !nextSize.eq(keptSize);
  if (!priceChanged && !sizeChanged) return { status: "noop" };

  const sizeWire = market.formatSize(nextSize);
  return {
    status: "ready",
    oid: order.oid,
    order: {
      a: SPOT_ASSET_OFFSET + market.assetIndex,
      b: order.isBuy,
      p: nextPrice,
      s: sizeWire,
      r: false,
      t: { limit: { tif } },
      ...(order.cloid !== undefined ? { c: order.cloid } : {}),
    },
    priceChanged,
    sizeChanged,
    notional: safeBN(nextPrice).times(sizeWire),
  };
}
