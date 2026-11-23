import BigNumber from "bignumber.js";

import { ratioToPct, toUsd } from "@sigla/agent-tooling";
import { formatHlSize, roundHlPriceTo, safeBN } from "@sigla/shared-kernel/server";

import type {
  HlModifyIntent,
  HlModifyQuote,
  HlModifyQuoteRow,
  HlModifyTarget,
  HlModifyTargetOutcome,
} from "../protocol/hlModifyProtocol";
import type { HlOrderMarketType, HlOrderSide } from "../protocol/hlOrderProtocol";
import { tpslWouldFire } from "./hlPositionTpsl";

// 改单的纯函数（SIGLA-1837，spec §6.2）：建意图时对着此刻的挂单把入参展开成快照、报价成 `batchModify` 的 wire、执行后把逐笔
// 回执 + 原单回读归成每笔结论。BigNumber 全程（铁律 3）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-multiple-orders ·
// 实测 docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md：一律 `batchModify`、不带 `always_place`（带了会在原单已成交 / 已撤时
// 照样下新单）；不带时 GTC 被改成 ALO，**新价越过盘口 = 原单撤了、新单没下**，故会立即成交的价格在报价阶段就拒。

/** 此刻的一笔挂单（`frontendOpenOrders` 投影）+ 它的市场。 */
export interface ModifyCandidate {
  readonly oid: number;
  readonly cloid: string | null;
  readonly marketType: HlOrderMarketType;
  readonly coin: string;
  readonly asset: number;
  readonly label: string;
  readonly side: HlOrderSide;
  /** HL `orderType` 原值。 */
  readonly orderType: string;
  /** HL 判它是触发单（`triggerCondition` ≠ `N/A` / spot `isTrigger`）。 */
  readonly isTrigger: boolean;
  readonly reduceOnly: boolean;
  readonly isPositionTpsl: boolean;
  readonly limitPx: string;
  /** 剩余未成交量。 */
  readonly sz: string;
  readonly triggerPx: string;
}

/** 入参的一笔（cloid 已规范小写）。 */
export type ModifyPick = ({ readonly oid: number } | { readonly cloid: string }) & {
  readonly limitPx?: string;
  readonly size?: string;
  readonly triggerPx?: string;
};

export type ModifySnapshot =
  | { readonly ok: true; readonly targets: readonly HlModifyTarget[] }
  | { readonly ok: false; readonly error: "order_not_open"; readonly missing: readonly string[] }
  | { readonly ok: false; readonly error: "order_not_modifiable"; readonly message: string };

function pickLabel(pick: ModifyPick): string {
  return "oid" in pick ? `oid ${String(pick.oid)}` : `cloid ${pick.cloid}`;
}

/** 能改的单 → 它的种类；不能改的 → 理由（trailing / 未知类型）。 */
function kindOf(candidate: ModifyCandidate):
  | {
      readonly kind: "limit" | "trigger";
      readonly tpsl: "tp" | "sl" | null;
      readonly isMarket: boolean;
    }
  | string {
  if (candidate.orderType.startsWith("Trailing"))
    return "trailing stops cannot be modified (cancel it and set a new one with hl__set_position_tpsl)";
  if (!candidate.isTrigger)
    return candidate.orderType === "Limit"
      ? { kind: "limit", tpsl: null, isMarket: false }
      : `${candidate.orderType} orders cannot be modified`;
  const tpsl = candidate.orderType.startsWith("Take Profit")
    ? "tp"
    : candidate.orderType.startsWith("Stop")
      ? "sl"
      : null;
  if (tpsl === null) return `${candidate.orderType} orders cannot be modified`;
  return { kind: "trigger", tpsl, isMarket: candidate.orderType.endsWith("Market") };
}

/**
 * 入参 → 快照。点名的任何一笔此刻不在挂单里 → 整单不建（`order_not_open`，列出哪几笔）；同一笔点了两次、不能改的类型、
 * 改了这一类不能改的字段 → `order_not_modifiable`。按原 oid 升序。
 */
export function snapshotModify(
  open: readonly ModifyCandidate[],
  picks: readonly ModifyPick[],
): ModifySnapshot {
  const missing: string[] = [];
  const chosen = new Map<number, HlModifyTarget>();
  for (const pick of picks) {
    const candidate = open.find((order) =>
      "oid" in pick
        ? order.oid === pick.oid
        : order.cloid !== null && order.cloid.toLowerCase() === pick.cloid.toLowerCase(),
    );
    if (candidate === undefined) {
      missing.push(pickLabel(pick));
      continue;
    }
    if (chosen.has(candidate.oid))
      return {
        ok: false,
        error: "order_not_modifiable",
        message: `oid ${String(candidate.oid)} is listed twice; give each order once`,
      };
    const kind = kindOf(candidate);
    if (typeof kind === "string")
      return {
        ok: false,
        error: "order_not_modifiable",
        message: `oid ${String(candidate.oid)}: ${kind}`,
      };
    const notFor = (field: string, what: string) => ({
      ok: false as const,
      error: "order_not_modifiable" as const,
      message: `oid ${String(candidate.oid)}: ${field} cannot be changed on ${what}`,
    });
    if (kind.kind === "limit" && pick.triggerPx !== undefined)
      return notFor("triggerPx", "a plain limit order");
    if (kind.kind === "trigger" && kind.isMarket && pick.limitPx !== undefined)
      return notFor("limitPx", "a market TP/SL (it fills at market; change triggerPx)");
    if (candidate.isPositionTpsl && pick.size !== undefined)
      return notFor("size", "a whole-position TP/SL (it always covers the whole position)");
    chosen.set(candidate.oid, {
      oid: candidate.oid,
      marketType: candidate.marketType,
      coin: candidate.coin,
      asset: candidate.asset,
      label: candidate.label,
      side: candidate.side,
      orderType: candidate.orderType,
      kind: kind.kind,
      tpsl: kind.tpsl,
      isMarket: kind.isMarket,
      reduceOnly: candidate.reduceOnly,
      isPositionTpsl: candidate.isPositionTpsl,
      cloid: candidate.cloid,
      from: {
        limitPx: candidate.limitPx,
        size: candidate.isPositionTpsl ? "0" : candidate.sz,
        triggerPx: kind.kind === "trigger" ? candidate.triggerPx : null,
      },
      to: {
        limitPx: pick.limitPx ?? null,
        size: pick.size ?? null,
        triggerPx: pick.triggerPx ?? null,
      },
    });
  }
  if (missing.length > 0) return { ok: false, error: "order_not_open", missing };
  return { ok: true, targets: [...chosen.values()].sort((a, b) => a.oid - b.oid) };
}

/** 报价时每个币的市场事实。 */
export interface ModifyMarket {
  readonly szDecimals: number;
  readonly markPx: string;
  /** perp 当前杠杆（读不到 / spot 为 null）。 */
  readonly leverage: number | null;
  /** 此刻盘口最优买 / 卖价（只在有限价改价时读；读不到 / 单边空为 null，退回按 mark 判）。 */
  readonly bestBid: string | null;
  readonly bestAsk: string | null;
}

/** `batchModify` 一笔的 wire（签名键序归执行适配器）。 */
export interface HlModifyWire {
  readonly oid: number;
  readonly order: {
    readonly a: number;
    readonly b: boolean;
    readonly p: string;
    readonly s: string;
    readonly r: boolean;
    readonly t:
      | { readonly limit: { readonly tif: "Gtc" } }
      | {
          readonly trigger: {
            readonly isMarket: boolean;
            readonly triggerPx: string;
            readonly tpsl: "tp" | "sl";
          };
        };
    readonly c: `0x${string}`;
  };
}

export type ModifyQuoteResult =
  | {
      readonly ok: true;
      readonly quote: HlModifyQuote;
      readonly wire: readonly HlModifyWire[];
    }
  | {
      readonly ok: false;
      readonly error: "price_would_cross" | "invalid_input" | "connector_unavailable";
      readonly message: string;
    };

/**
 * 限价新价会立即成交（不带 `always_place` 时 HL 会先撤原单、再按 post-only 拒新单，实测 M6）：买 ≥ 最优卖价 / 卖 ≤ 最优买价；
 * 盘口读不到时退回按 mark 保守判。返回判据用的那个价（null = 不会成交）。
 */
export function limitWouldCross(
  side: HlOrderSide,
  limitPx: string,
  market: Pick<ModifyMarket, "markPx" | "bestBid" | "bestAsk">,
): string | null {
  const reference = (side === "buy" ? market.bestAsk : market.bestBid) ?? market.markPx;
  const crosses = side === "buy" ? !safeBN(limitPx).lt(reference) : !safeBN(limitPx).gt(reference);
  return crosses ? reference : null;
}

/**
 * 意图 + 现读挂单剩余量 / 市场 → `batchModify` wire + 展示快照。没改数量的沿用**此刻**的剩余量（部分成交了就不再把已成交部分
 * 挂回去）；市价触发单改触发价时，保护价按原单「限价 ÷ 触发价」的比例跟着挪（保留下单方定的滑点）。`cloids` = 每笔新单带的
 * cloid（原单有就沿用，没有给派生的）。
 */
export function quoteModify(
  intent: HlModifyIntent,
  remaining: ReadonlyMap<number, string>,
  markets: ReadonlyMap<string, ModifyMarket>,
  cloids: ReadonlyMap<number, `0x${string}`>,
  asOf: string,
): ModifyQuoteResult {
  const rows: HlModifyQuoteRow[] = [];
  const wire: HlModifyWire[] = [];
  let added = safeBN(0);
  let maxOrder = safeBN(0);
  let leverage: number | null = null;
  for (const target of intent.targets) {
    const market = markets.get(target.coin);
    const cloid = cloids.get(target.oid);
    if (market === undefined || cloid === undefined)
      return {
        ok: false,
        error: "connector_unavailable",
        message: `${target.label} market data is unavailable`,
      };
    const mark = safeBN(market.markPx);
    if (!mark.isFinite() || !mark.gt(0))
      return {
        ok: false,
        error: "connector_unavailable",
        message: `no live price for ${target.label}`,
      };
    const row = quoteRow(target, remaining.get(target.oid) ?? target.from.size, market);
    if (!row.ok) return row;
    const { limitPx, size, triggerPx } = row;
    const label = `oid ${String(target.oid)} (${target.label})`;
    const crossAt =
      target.kind === "limit" && target.to.limitPx !== null
        ? limitWouldCross(target.side, limitPx, market)
        : null;
    if (crossAt !== null)
      return {
        ok: false,
        error: "price_would_cross",
        message: `${label}: the new ${target.side} price ${limitPx} would fill immediately (${target.side === "buy" ? "best ask" : "best bid"} ${crossAt}), and Hyperliquid would cancel the original order without placing the new one. Modify only to a resting price; to fill now, cancel it and place a market order.`,
      };
    if (
      target.kind === "trigger" &&
      target.to.triggerPx !== null &&
      triggerPx !== null &&
      tpslWouldFire(target.tpsl ?? "sl", target.side, triggerPx, market.markPx)
    )
      return {
        ok: false,
        error: "price_would_cross",
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 给模型的英文错误说明，不是用户界面展示位
        message: `${label}: the new trigger price ${triggerPx} would fire immediately at the mark price ${mark.toFixed()}.`,
      };
    const reference = target.kind === "limit" ? limitPx : (triggerPx ?? limitPx);
    const fromReference =
      target.kind === "limit"
        ? target.from.limitPx
        : (target.from.triggerPx ?? target.from.limitPx);
    const notional = target.isPositionTpsl ? null : safeBN(size).times(reference);
    const increase =
      target.reduceOnly || notional === null
        ? safeBN(0)
        : BigNumber.max(notional.minus(safeBN(target.from.size).times(fromReference)), 0);
    added = added.plus(increase);
    if (!target.reduceOnly && notional !== null) {
      maxOrder = BigNumber.max(maxOrder, notional);
      if (market.leverage !== null) leverage = Math.max(leverage ?? 0, market.leverage);
    }
    const sign = target.side === "buy" ? 1 : -1;
    rows.push({
      oid: target.oid,
      markPx: mark.toFixed(),
      limitPx,
      size,
      triggerPx,
      notionalUsd: notional === null ? null : toUsd(notional),
      addedNotionalUsd: toUsd(increase),
      adverseDeviationPct:
        target.kind === "limit"
          ? ratioToPct(safeBN(limitPx).minus(mark).times(sign).div(mark))
          : null,
    });
    wire.push({
      oid: target.oid,
      order: {
        a: target.asset,
        b: target.side === "buy",
        p: limitPx,
        s: size,
        r: target.reduceOnly,
        t:
          target.kind === "limit"
            ? // 不带 always_place 时 HL 把非立即成交的 GTC 改成 ALO（实测），这里照发 GTC
              { limit: { tif: "Gtc" } }
            : { trigger: { isMarket: target.isMarket, triggerPx: triggerPx!, tpsl: target.tpsl! } },
        c: cloid,
      },
    });
  }
  return {
    ok: true,
    quote: {
      asOf,
      rows,
      addedNotionalUsd: toUsd(added),
      maxOrderNotionalUsd: toUsd(maxOrder),
      leverage,
    },
    wire,
  };
}

function quoteRow(
  target: HlModifyTarget,
  currentSize: string,
  market: ModifyMarket,
):
  | {
      readonly ok: true;
      readonly limitPx: string;
      readonly size: string;
      readonly triggerPx: string | null;
    }
  | { readonly ok: false; readonly error: "invalid_input"; readonly message: string } {
  const label = `oid ${String(target.oid)} (${target.label})`;
  const round = (raw: string | BigNumber) =>
    roundHlPriceTo(raw, market.szDecimals, target.side, target.marketType);
  let triggerPx: string | null = target.from.triggerPx;
  let limitPx = target.from.limitPx;
  try {
    if (target.kind === "trigger" && target.to.triggerPx !== null) {
      triggerPx = round(target.to.triggerPx);
      const fromTrigger = safeBN(target.from.triggerPx);
      if (target.isMarket)
        limitPx = round(
          fromTrigger.gt(0)
            ? safeBN(triggerPx).times(safeBN(target.from.limitPx).div(fromTrigger))
            : safeBN(triggerPx),
        );
    }
    if (target.to.limitPx !== null) limitPx = round(target.to.limitPx);
  } catch {
    return {
      ok: false,
      error: "invalid_input",
      message: `${label}: the price is too small for this market`,
    };
  }
  let size: string;
  if (target.isPositionTpsl) size = "0";
  else
    try {
      size = formatHlSize(target.to.size ?? currentSize, market.szDecimals);
    } catch {
      return {
        ok: false,
        error: "invalid_input",
        message: `${label}: the size is below the smallest lot (${String(market.szDecimals)} decimals) of this market`,
      };
    }
  return { ok: true, limitPx, size, triggerPx };
}

/** `batchModify` 对这一笔的逐笔回执：新单挂上 / 立即成交 / HL 的 error 原句 / 没有回执（结果未知、驱逐后回读）。 */
export type ModifyAck =
  | { readonly kind: "placed"; readonly oid: number }
  | { readonly kind: "error"; readonly message: string }
  | null;

/** 原单按 oid 回读（`orderStatus`）。 */
export interface ModifyReadBackOriginal {
  readonly status: string;
  /** 状态变更时刻（毫秒）。 */
  readonly statusTimestamp: number;
}

/** HL 对「原单已成交 / 已撤」的逐笔原句（实测）。 */
const ORIGINAL_GONE = "Cannot modify canceled or filled order";
/** 原单已撤、新单下单失败（实测 `Error placing new order during modify: …`）。 */
const NEW_ORDER_FAILED = "Error placing new order during modify";

/**
 * 逐笔回执 + 原单回读 + 按 cloid 找到的新单 → 结论。逐笔 error 分两种：原单已不在（`not_open`）/ 新单被拒——后者再看原单还挂不挂
 *（实测 post-only 被拒时原单已被撤掉）。没有回执时只信回读：原单还挂着 = 没改成；原单在提交后被撤且找到了新单 = 改成了。
 */
export function classifyModified(
  oid: number,
  ack: ModifyAck,
  original: ModifyReadBackOriginal | null,
  replacementOid: number | null,
  submittedAtMs: number,
): HlModifyTargetOutcome {
  const base = { oid, hlStatus: original?.status ?? null };
  if (ack?.kind === "placed")
    return { ...base, status: "modified", newOid: ack.oid, hlMessage: null };
  const hlMessage = ack?.kind === "error" ? ack.message.slice(0, 200) : null;
  if (ack?.kind === "error" && ack.message.startsWith(ORIGINAL_GONE))
    return { ...base, status: "not_open", newOid: null, hlMessage };
  if (original?.status === "open")
    return { ...base, status: "rejected_kept", newOid: null, hlMessage };
  if (ack === null && replacementOid !== null)
    return { ...base, status: "modified", newOid: replacementOid, hlMessage: null };
  const cancelledByUs =
    original?.status === "canceled" && original.statusTimestamp >= submittedAtMs - 1_000;
  if (ack?.kind === "error" && (cancelledByUs || ack.message.startsWith(NEW_ORDER_FAILED)))
    return { ...base, status: "rejected_cancelled", newOid: null, hlMessage };
  if (original !== null && original.status !== "canceled")
    return { ...base, status: "not_open", newOid: null, hlMessage };
  return { ...base, status: "unknown", newOid: null, hlMessage };
}

/** 回执里给模型的一句话。 */
export function describeModifyOutcomes(targets: readonly HlModifyTargetOutcome[]): string {
  const count = (status: HlModifyTargetOutcome["status"]) =>
    targets.filter((target) => target.status === status).length;
  const parts = [
    `${String(count("modified"))} of ${String(targets.length)} modified (new oids in targets)`,
  ];
  if (count("not_open") > 0)
    parts.push(`${String(count("not_open"))} had already filled or been cancelled`);
  if (count("rejected_kept") > 0)
    parts.push(`${String(count("rejected_kept"))} rejected, the original order is still open`);
  if (count("rejected_cancelled") > 0)
    parts.push(
      `${String(count("rejected_cancelled"))} rejected AFTER Hyperliquid cancelled the original order, so that order is gone: tell the user`,
    );
  if (count("unknown") > 0)
    parts.push(
      `${String(count("unknown"))} could not be confirmed: check hl__get_orders before retrying`,
    );
  return `${parts.join("; ")}.`;
}
