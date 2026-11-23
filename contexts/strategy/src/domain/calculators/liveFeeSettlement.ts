import BigNumber from "bignumber.js";

import type { DeploymentEvent } from "../entities/deployment";
import type { ClosedTrade, Fill } from "../ledger/records";

// 实盘回执成交的手续费结算（SIGLA-2054 / 2053，spec §11.5）：Bot 的下单回执不带手续费，收盘下单当时记下的成交手续费是暂记数
//（`applyLiveReceipt`）；之后对账按 HL 成交明细补上实收，记 `fee_reconciled`（按 HL oid）。成交事件本身不带 oid，靠同一次回执
// 一起写下的 `live_write`（回执里有 oid）对上：`applyLiveReceipt` 按 live_write → fill → trade? 的顺序写，同一部署内的编号连续。
// 账本合计（`fees` / `builderFees`）对账时已经换成实收，这里只给逐笔展示用。

/** 事件 + 它在部署内的编号（从 1 起，按写入先后）。 */
export interface SequencedEvent {
  readonly seq: number;
  readonly event: DeploymentEvent;
}

/** 结算要读的事件种类（其余种类不影响结果）。 */
export const LIVE_SETTLEMENT_EVENT_KINDS = [
  "live_write",
  "fill",
  "trade",
  "fee_reconciled",
] as const satisfies readonly DeploymentEvent["kind"][];

/** 回执成交的结算状态：展示时标暂记、标部分成交。 */
export interface FillSettlement {
  /** 还有一部分没对上 HL 实收，手续费是暂记数。 */
  readonly provisional: boolean;
  /** IOC 只成交了一部分时下单的数量；全部成交为 null。 */
  readonly requestedSize: string | null;
}

/** 一笔回执成交按 HL 实收结算后的手续费。 */
export interface SettledFill extends FillSettlement {
  /** HL 手续费：已对上的部分取实收，还没对上的部分按回执暂记数。 */
  readonly hlFee: string;
  readonly builderFee: string;
}

/** 平仓回执对应的那笔交易，按平仓成交的实收手续费修正后的数字。 */
export interface SettledTrade {
  readonly hlFee: string;
  readonly builderFee: string;
  readonly netPnl: string;
}

export interface LiveFeeSettlements {
  /** 按成交事件的编号：回执成交（交易所上触发的成交本来就是实收，不在里面）。 */
  readonly fills: ReadonlyMap<number, SettledFill>;
  /** 按交易事件的编号：平仓回执已对上实收的交易。 */
  readonly trades: ReadonlyMap<number, SettledTrade>;
}

/** 一次回执：成交事件的编号与内容、只减仓的平仓带出的那笔交易、IOC 部分成交时下单的数量。 */
interface Receipt {
  readonly fillSeq: number;
  readonly fill: Fill;
  readonly closed: { readonly seq: number; readonly trade: ClosedTrade } | null;
  readonly requestedSize: string | null;
}

/** 对账陆续补上的实收（按 HL oid 累加）。 */
interface Matched {
  readonly size: BigNumber;
  readonly hlFee: BigNumber;
  readonly builderFee: BigNumber;
}

/** `events` 按编号从小到大。 */
export function liveFeeSettlements(events: readonly SequencedEvent[]): LiveFeeSettlements {
  const bySeq = new Map(events.map((item) => [item.seq, item.event]));
  const receipts = new Map<number, Receipt>();
  const matched = new Map<number, Matched>();
  for (const { seq, event } of events) {
    if (event.kind === "live_write") {
      const receipt = receiptOf(seq, event, bySeq);
      if (receipt !== null) receipts.set(receipt.oid, receipt.receipt);
    } else if (event.kind === "fee_reconciled" && receipts.has(event.oid)) {
      const before = matched.get(event.oid);
      matched.set(event.oid, {
        size: (before?.size ?? new BigNumber(0)).plus(event.size),
        hlFee: (before?.hlFee ?? new BigNumber(0)).plus(event.hlFee),
        builderFee: (before?.builderFee ?? new BigNumber(0)).plus(event.builderFee),
      });
    }
  }
  const fills = new Map<number, SettledFill>();
  const trades = new Map<number, SettledTrade>();
  for (const [oid, receipt] of receipts) {
    const reconciled = matched.get(oid);
    const settled = settleFill(receipt, reconciled);
    fills.set(receipt.fillSeq, settled);
    if (receipt.closed !== null && reconciled !== undefined)
      trades.set(receipt.closed.seq, settleTrade(receipt.closed.trade, receipt.fill, settled));
  }
  return { fills, trades };
}

/**
 * 成交回执（`live_write` 回 filled / partially_filled）连同紧跟着写下的成交与交易；对不上就不是回执成交。只减仓的平仓才带出
 * 交易：反手时开仓单平掉旧仓，对账的差额账本记在新仓位上（`matchRecordedFill`），平掉的那笔不再修正。部分成交按回执的成交量
 * 与下单量判（停止、换版本等生命周期写不记 `partial_fill`）。
 */
function receiptOf(
  seq: number,
  write: Extract<DeploymentEvent, { kind: "live_write" }>,
  bySeq: ReadonlyMap<number, DeploymentEvent>,
): { readonly oid: number; readonly receipt: Receipt } | null {
  const { outcome, request, time } = write;
  if (outcome.status !== "filled" && outcome.status !== "partially_filled") return null;
  if (request.action.kind !== "order" || request.action.triggerPx !== undefined) return null;
  const filled = bySeq.get(seq + 1);
  if (filled?.kind !== "fill" || filled.time !== time) return null;
  const next = bySeq.get(seq + 2);
  const traded = next?.kind === "trade" && next.time === time ? next.trade : null;
  const { size, reduceOnly } = request.action;
  return {
    oid: outcome.oid,
    receipt: {
      fillSeq: seq + 1,
      fill: filled.fill,
      closed: reduceOnly && traded !== null ? { seq: seq + 2, trade: traded } : null,
      requestedSize: new BigNumber(outcome.filledSize).lt(size) ? size : null,
    },
  };
}

/** 已对上的部分取实收；没对上的部分按回执暂记数按量摊。 */
function settleFill(receipt: Receipt, matched: Matched | undefined): SettledFill {
  const { fill, requestedSize } = receipt;
  const size = new BigNumber(fill.size);
  const left = BigNumber.max(size.minus(matched?.size ?? 0), 0);
  const share = (recorded: string) =>
    size.isZero() ? new BigNumber(0) : new BigNumber(recorded).times(left).div(size);
  return {
    hlFee: (matched?.hlFee ?? new BigNumber(0)).plus(share(fill.hlFee)).toFixed(),
    builderFee: (matched?.builderFee ?? new BigNumber(0)).plus(share(fill.builderFee)).toFixed(),
    provisional: left.gt(0),
    requestedSize,
  };
}

/** 平仓成交的手续费从暂记换成实收，差额按这笔交易占成交的量摊进交易，净盈亏同减。 */
function settleTrade(trade: ClosedTrade, fill: Fill, settled: SettledFill): SettledTrade {
  const size = new BigNumber(fill.size);
  const ratio = size.isZero() ? new BigNumber(0) : new BigNumber(trade.size).div(size);
  const hlDelta = new BigNumber(settled.hlFee).minus(fill.hlFee).times(ratio);
  const builderDelta = new BigNumber(settled.builderFee).minus(fill.builderFee).times(ratio);
  return {
    hlFee: new BigNumber(trade.hlFee).plus(hlDelta).toFixed(),
    builderFee: new BigNumber(trade.builderFee).plus(builderDelta).toFixed(),
    netPnl: new BigNumber(trade.netPnl).minus(hlDelta).minus(builderDelta).toFixed(),
  };
}
