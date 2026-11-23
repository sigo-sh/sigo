import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { CLOSE_POSITION_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { MarginService, type OrderBookSnapshot } from "../../margin/MarginService";

export interface ReversePlan {
  readonly position: Position;
  readonly market: PerpMarket;
  /** 市价定价参考（mid/mark）。 */
  readonly mid: string;
}

/**
 * 反向开仓单参数 —— 单笔 2×size 反向市价、**非 reduceOnly**（前半平掉当前仓、后半反向开等量）。
 *
 * HL 文档未直接定义「reverse」，依据 reduceOnly 官方语义（reduceOnly=只减仓、不开反向新仓）
 * 反推：反向必为非 reduceOnly 的反向单；设计稿警告「100% reverse 不保证」与单笔 2×size 市价
 * 可能部分成交相符。待 testnet QA 实测确认。
 */
export function buildReverseVars(plan: ReversePlan): PlaceOrderVars | null {
  const { position, market, mid } = plan;
  if (position.isFlat || !new BigNumber(mid).gt(0)) return null;
  const sizeBN = position.absSize.multipliedBy(2);
  if (sizeBN.lte(0)) return null;

  return {
    kind: "market",
    market,
    side: position.isLong ? "sell" : "buy",
    size: market.formatSize(sizeBN),
    slippageBps: CLOSE_POSITION_MAX_SLIPPAGE_BPS,
    mid,
    reduceOnly: false,
  };
}

export interface ReverseEstimateInput {
  readonly plan: ReversePlan;
  readonly account?: AccountSummary;
  readonly accountMode?: AccountAbstractionMode;
  /** 强平价锚点（HL `markPx`）。 */
  readonly markPrice?: string;
  /** 市价单 walk 边界基准；缺省回退 `markPrice`。 */
  readonly midPrice?: string | null;
  /** 盘口快照；缺盘口 ⇒ 强平价 null（同下单区 footer，SIGLA-97）。 */
  readonly book?: OrderBookSnapshot;
}

export interface ReverseEstimate {
  /** 实际下单量（2× 持仓，已按 szDecimals 规整），与 `buildReverseVars` 提交的 `size` 同源。 */
  readonly orderSize: string;
  /** 反手后净持仓的预估强平价；`null` = 输入未齐或无解 → UI 印 `N/A`。 */
  readonly liquidationPrice: BigNumber | null;
}

/**
 * 反手确认摘要 —— 先取 canonical 反手单（`buildReverseVars`），再把同一 side / size 喂给
 * ADR-0101 净持仓求解器：「下单后净持仓」即反手后的仓位，求出来就是反手后强平价。
 * 不复制 2× 数量、方向或强平公式。杠杆 / 保证金模式沿用现仓（HL 按 asset 维持该设置）。
 */
export function estimateReverse(input: ReverseEstimateInput): ReverseEstimate | null {
  const order = buildReverseVars(input.plan);
  if (order === null || order.kind !== "market") return null;

  const { position, market } = input.plan;
  const { account, accountMode, markPrice } = input;
  const liquidationPrice =
    account !== undefined && accountMode !== undefined && markPrice !== undefined
      ? MarginService.estimateForOrder({
          market,
          side: order.side === "buy" ? "long" : "short",
          size: order.size,
          price: markPrice,
          leverage: position.leverage,
          marginMode: position.marginMode,
          account,
          accountMode,
          position,
          reduceOnly: false,
          markPrice,
          limitPrice: null,
          ...(input.book ? { book: input.book } : {}),
          midPrice: input.midPrice ?? markPrice,
          maxSlippageBps: order.slippageBps,
        }).liquidationPrice
      : null;

  return { orderSize: order.size, liquidationPrice };
}
