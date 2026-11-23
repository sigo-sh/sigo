/**
 * OrderBook entity —— 服务端分组盘口的读模型（投影）。
 *
 * 来源：HL 服务端 grouped levels 经累计深度投影后的双侧档位（已 slice 到可视档数）。
 * 收编累计深度 / maxDepth / 每档深度占比派生。
 *
 * 设计要点：
 * - 累计深度（bidDepth/askDepth/maxDepth）构造时算一次，避免每档 Row 重复构造 BigNumber
 * - 单次读取的派生（distanceFromMid）按需算
 * - 格式化（toFixed/ROUND）留 UI；entity 只出 raw BigNumber
 * - 无值语义用 `null`（盘口或权威 mid 未就绪时）
 */
import BigNumber from "bignumber.js";

import type { Numeric } from "@sigla/shared-kernel";

import type { ProjectedOrderBookLevel } from "./OrderBookDepthProjection";

export interface OrderBookLevels {
  readonly bids: ReadonlyArray<ProjectedOrderBookLevel>;
  readonly asks: ReadonlyArray<ProjectedOrderBookLevel>;
}

export class OrderBook {
  readonly bids: ReadonlyArray<ProjectedOrderBookLevel>;
  readonly asks: ReadonlyArray<ProjectedOrderBookLevel>;
  readonly bidDepth: BigNumber;
  readonly askDepth: BigNumber;
  readonly maxDepth: BigNumber;

  constructor(levels: OrderBookLevels) {
    this.bids = levels.bids;
    this.asks = levels.asks;
    this.bidDepth = tailTotal(levels.bids);
    this.askDepth = tailTotal(levels.asks);
    this.maxDepth = BigNumber.maximum(this.bidDepth, this.askDepth);
  }

  get bestBid(): ProjectedOrderBookLevel | undefined {
    return this.bids[0];
  }

  get bestAsk(): ProjectedOrderBookLevel | undefined {
    return this.asks[0];
  }

  distanceFromMid(levelPx: Numeric, midPx: Numeric | null | undefined): BigNumber | null {
    if (midPx === null || midPx === undefined) return null;
    const level = new BigNumber(levelPx);
    const mid = new BigNumber(midPx);
    if (!level.isFinite() || !mid.isFinite() || mid.isLessThanOrEqualTo(0)) return null;
    return level.minus(mid).absoluteValue().dividedBy(mid).multipliedBy(100);
  }

  depthRatioOf(total: Numeric): BigNumber {
    const max = this.maxDepth;
    if (max.isLessThanOrEqualTo(0)) return new BigNumber(0);
    return BigNumber.minimum(new BigNumber(total).dividedBy(max), 1).multipliedBy(100);
  }
}

function tailTotal(levels: ReadonlyArray<ProjectedOrderBookLevel>): BigNumber {
  const last = levels[levels.length - 1];
  return last === undefined ? new BigNumber(0) : new BigNumber(last.total);
}
