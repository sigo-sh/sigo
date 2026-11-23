import BigNumber from "bignumber.js";

import { floorHlSizeToLot } from "@sigla/shared-kernel/server";

import { addSize, reduceSize } from "../calculators/positionScaling";
import { riskEntrySize } from "../calculators/riskEntrySize";
import { toLedger } from "../ledger/bridge";
import { entrySide, exitSide } from "../ledger/exitOrders";
import type { StoredPosition } from "../ledger/ledgerSnapshot";
import type { AddIntent, OrderIntent } from "../signal/dsl";
import type { MarketSpec } from "../value-objects/marketData";
import { LiveLedger, type LiveLedgerSnapshot } from "./ledger";
import type { LiveWriteRequest, LiveWriteSource } from "./write";

export interface LiveSkipped {
  readonly intentId: string;
  readonly reason:
    | "notional_below_minimum"
    | "size_below_lot"
    | "no_equity"
    | "price_below_tick"
    | "invalid_risk_stop"
    | "superseded_trailing"
    | "entry_aborted"
    /** 加仓时本仓之外没有可用保证金了（SIG-205）。 */
    | "insufficient_margin";
}

export interface LivePlannedAction {
  readonly breakoutReplacement?: { readonly barOpenTime: number; readonly oid: number };
  readonly action: LiveWriteRequest["action"];
  readonly takeProfitTier?: {
    readonly index: number;
    readonly entryTime: number;
    readonly triggerPx: string;
  };
  readonly cancelTakeProfitTier?: true;
  readonly intentId: string;
  readonly reason: string | null;
  /** 离场动作成功后才更新本地已挂声明。 */
  readonly protection?: { readonly kind: "tpsl" | "trailing"; readonly signature: string | null };
  /**
   * 替换离场单时撤旧单的前提（SIG-199）：本地已挂声明已经是这个签名，也就是新的那张 / 那对已经挂上。新单被拒、被闸拒时
   * 签名不变，这笔撤单不发，旧单留在交易所与账本上，下一分钟对账再试一遍「先挂新的、再撤旧的」。
   */
  readonly afterProtection?: {
    readonly kind: "tpsl" | "trailing";
    readonly signature: string;
  };
  readonly roles?: {
    readonly tp: string | null;
    readonly sl: string | null;
    readonly trailing: string | null;
  };
}

export interface LivePlannedWrite extends Omit<LivePlannedAction, "action"> {
  readonly request: LiveWriteRequest;
}

export interface LivePlanContext {
  readonly deploymentId: string;
  readonly barOpenTime: number;
  readonly coin: string;
  readonly leverage: number;
  readonly equity: string;
  readonly seq: number;
  /** 分钟对账补挂离场单为 `sync`，生命周期操作为 `lifecycle`（见 `LiveWriteRequest.key`）。 */
  readonly source?: LiveWriteSource;
}

export function keyLiveActions(
  actions: readonly LivePlannedAction[],
  context: LivePlanContext,
): LivePlannedWrite[] {
  return actions.map(({ action, ...binding }, index) => ({
    ...binding,
    request: {
      deploymentId: context.deploymentId,
      key: {
        barOpenTime: context.barOpenTime,
        seq: context.seq + index,
        ...(context.source === undefined ? {} : { source: context.source }),
      },
      override: {
        coin: context.coin,
        leverage: context.leverage,
        maxOrderNotionalUsd: BigNumber.max(
          0,
          new BigNumber(context.equity).times(context.leverage),
        ).toFixed(),
      },
      action,
    },
  }));
}

export interface LivePlanInput extends LivePlanContext {
  readonly intents: readonly OrderIntent[];
  readonly ledger: LiveLedgerSnapshot;
  readonly market: MarketSpec;
  readonly close: string;
}

/**
 * HL 永续单笔最小名义（USDC，`MinTradeNtl`）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses
 * 只减仓的部分平仓同样受限，整仓平掉不受（docs/spikes/strategy-add-reduce/FINDINGS.md）。
 */
const MIN_ORDER_NOTIONAL = 10;

/**
 * 普通反手先平旧仓。突破反手等同一张触发单冲销旧仓并打开新仓。加仓（SIG-205）= 同向、非只减仓的 IOC，减仓 = 只减仓 IOC；两者
 * 数量与回测同一口径（`calculators/positionScaling.ts`）。部分减仓的名义不到 $10 时 HL 拒单（testnet 实测），这里先跳过；整仓
 * 平掉不受这个下限限制。
 */
export function planLiveWrites(input: LivePlanInput): {
  writes: LivePlannedWrite[];
  skipped: LiveSkipped[];
} {
  const actions: LivePlannedAction[] = [];
  const skipped: LiveSkipped[] = [];
  let position = input.ledger.position;
  for (const intent of input.intents) {
    if (intent.kind === "exit") continue;
    if (intent.kind === "cancel" || intent.kind === "entry") {
      const oids = input.ledger.orders
        .filter((order) => order.role === "entry" && order.intentId === intent.id)
        .map((order) => order.oid);
      if (oids.length > 0)
        actions.push({
          action: { kind: "cancel", coin: input.coin, oids },
          intentId: intent.id,
          reason: null,
        });
    }
    if (intent.kind === "cancel") continue;
    if (intent.kind === "close") {
      if (position?.entryId !== intent.id) continue;
      const held = new BigNumber(position.size);
      const size = reduceSize(held, intent.qtyPercent, input.market.szDecimals);
      const whole = size.eq(held);
      if (size.isZero()) {
        skipped.push({ intentId: intent.id, reason: "size_below_lot" });
        continue;
      }
      if (!whole && size.times(input.close).lt(MIN_ORDER_NOTIONAL)) {
        skipped.push({ intentId: intent.id, reason: "notional_below_minimum" });
        continue;
      }
      actions.push({
        intentId: intent.id,
        reason: intent.reason,
        action: {
          kind: "order",
          coin: input.coin,
          side: exitSide(position.direction),
          // 整仓沿用账本记的数量原文（同 DSL 9 之前）
          size: whole ? position.size : size.toFixed(),
          type: "ioc",
          limitPx: null,
          reduceOnly: true,
        },
      });
      position = whole ? null : { ...position, size: held.minus(size).toFixed() };
      continue;
    }
    if (intent.kind === "add") {
      if (position?.entryId !== intent.id || position.direction !== intent.direction) continue;
      const added = planAdd(intent, input, position);
      if ("reason" in added) {
        skipped.push({ intentId: intent.id, reason: added.reason });
        continue;
      }
      actions.push({
        intentId: intent.id,
        reason: intent.reason,
        action: {
          kind: "order",
          coin: input.coin,
          side: entrySide(position.direction),
          size: added.size.toFixed(),
          type: "ioc",
          limitPx: null,
          reduceOnly: false,
        },
      });
      position = { ...position, size: added.size.plus(position.size).toFixed() };
      continue;
    }
    if (position?.direction === intent.direction) continue;
    const side = entrySide(intent.direction);
    const { szDecimals } = input.market;
    const priceRule = { kind: "price", side, szDecimals } as const;
    const trigger = intent.stop == null ? null : toLedger(intent.stop, priceRule);
    const limitRule =
      trigger === null ? priceRule : { ...priceRule, side: exitSide(intent.direction) };
    const limit = intent.limit === null ? null : toLedger(intent.limit, limitRule);
    const price = limit ?? trigger ?? new BigNumber(input.close);
    const reversalSize = trigger === null ? undefined : position?.size;
    if (position !== null && reversalSize === undefined) {
      actions.push({
        intentId: intent.id,
        reason: intent.reason,
        action: {
          kind: "order",
          coin: input.coin,
          side: exitSide(position.direction),
          size: position.size,
          type: "ioc",
          limitPx: null,
          reduceOnly: true,
        },
      });
      position = null;
    }
    const equity = new BigNumber(input.equity);
    if (equity.lte(0)) {
      skipped.push({ intentId: intent.id, reason: "no_equity" });
      continue;
    }
    if (!price.isFinite() || price.lte(0) || trigger?.lte(0)) {
      skipped.push({ intentId: intent.id, reason: "price_below_tick" });
      continue;
    }
    const qty = toLedger(intent.qty, { kind: "amount" });
    const requested =
      intent.qtyType === "fixed"
        ? qty
        : (intent.qtyType === "cash" ? qty : equity.times(qty).div(100)).div(price);
    const size =
      intent.qtyType === "risk"
        ? riskEntrySize(intent, equity, input.leverage, szDecimals)
        : floorHlSizeToLot(
            BigNumber.min(requested, equity.times(input.leverage).div(price)),
            szDecimals,
          );
    if (size === null) {
      skipped.push({ intentId: intent.id, reason: "invalid_risk_stop" });
      continue;
    }
    if (size.lte(0)) {
      skipped.push({ intentId: intent.id, reason: "size_below_lot" });
      continue;
    }
    if (size.times(price).lt(MIN_ORDER_NOTIONAL)) {
      skipped.push({ intentId: intent.id, reason: "notional_below_minimum" });
      continue;
    }
    actions.push({
      intentId: intent.id,
      reason: intent.reason,
      action: {
        kind: "order",
        coin: input.coin,
        side,
        size: size.plus(reversalSize ?? 0).toFixed(),
        type: limit === null ? "ioc" : "gtc",
        limitPx: limit?.toFixed() ?? null,
        ...(trigger === null ? {} : { triggerPx: trigger.toFixed() }),
        ...(reversalSize === undefined ? {} : { reversalSize }),
        reduceOnly: false,
      },
    });
    if (trigger !== null) continue;
    // 仅为本次纯规划提供顺序视图；实际持仓只由成交回执更新。
    position = {
      entryId: intent.id,
      direction: intent.direction,
      size: size.toFixed(),
      entryTime: 0,
      entryPrice: price.toFixed(),
      entryHlFee: "0",
      entryBuilderFee: "0",
      entryReason: intent.reason,
      funding: "0",
      lowest: price.toFixed(),
      highest: price.toFixed(),
    };
  }
  return { writes: keyLiveActions(actions, input), skipped };
}

/**
 * 加仓数量（SIG-205）：决策价 = 信号收盘价，权益 = 部署权益（含未实现盈亏）；购买力只看本仓之外的可用保证金，与回测、模拟的
 * `SimulatedAccount.addAt` 同一口径。
 */
function planAdd(
  intent: AddIntent,
  input: LivePlanInput,
  position: StoredPosition,
): { readonly size: BigNumber } | { readonly reason: LiveSkipped["reason"] } {
  const price = new BigNumber(input.close);
  const equity = new BigNumber(input.equity);
  if (equity.lte(0)) return { reason: "no_equity" };
  if (!price.isFinite() || price.lte(0)) return { reason: "price_below_tick" };
  const leverage = new BigNumber(input.leverage);
  const freeMargin = new LiveLedger({ ...input.ledger, position }).freeMargin(leverage);
  if (freeMargin.lte(0)) return { reason: "insufficient_margin" };
  const { szDecimals } = input.market;
  const size = addSize({ intent, price, equity, freeMargin, leverage, szDecimals });
  if (size === null) return { reason: "invalid_risk_stop" };
  if (size.lte(0)) return { reason: "size_below_lot" };
  if (size.times(price).lt(MIN_ORDER_NOTIONAL)) return { reason: "notional_below_minimum" };
  return { size };
}
