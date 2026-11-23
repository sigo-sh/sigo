import { safeBN } from "@sigla/shared-kernel/server";

import type {
  HlCancelPreview,
  HlCancelRow,
  HlCancelTarget,
  HlCancelTargetOutcome,
} from "../protocol/hlCancelProtocol";
import type { HlOrderMarketType } from "../protocol/hlOrderProtocol";

// 撤单的纯函数（SIGLA-1836，spec §6.2）：建意图时把「逐笔点名 / all」对着此刻的挂单 + 运行中 TWAP 展开成快照；执行后把 HL
// 逐笔回执 + 按 oid 回读的状态归成每个目标的结论。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s（error 原句「Order was
// never placed, already canceled, or filled.」分不清三者，故按 oid 回读区分）·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid（状态取值）

/** 此刻可撤的一项（挂单或运行中 TWAP）+ 它在确认卡上的那一行。 */
export interface Cancelable {
  readonly target: HlCancelTarget;
  /** 挂单的 cloid（点名按 cloid 时对它）；TWAP 为 null。 */
  readonly cloid: string | null;
  readonly row: HlCancelRow;
}

/** 点名的一项：`coins` = 请求的 coin 规范成的 wire coin 集合（perp ticker / spot `@N`，可能两侧都有）。 */
export type CancelPick =
  | { readonly coins: ReadonlySet<string>; readonly oid: number }
  | { readonly coins: ReadonlySet<string>; readonly cloid: string }
  | { readonly coins: ReadonlySet<string>; readonly twapId: number };

export type CancelSelection =
  | {
      readonly all: true;
      readonly coins: ReadonlySet<string> | null;
      readonly marketType: HlOrderMarketType | null;
    }
  | { readonly all: false; readonly picks: readonly CancelPick[] };

export type CancelSnapshot =
  | {
      readonly ok: true;
      readonly targets: readonly HlCancelTarget[];
      readonly preview: HlCancelPreview;
    }
  | { readonly ok: false; readonly error: "no_open_orders" }
  | { readonly ok: false; readonly error: "order_not_open"; readonly missing: readonly string[] };

function idOf(target: HlCancelTarget): number {
  return target.kind === "order" ? target.oid : target.twapId;
}

/** 挂单在前、TWAP 在后，各按 id 升序：同一批单不论点名先后都是同一意图（同一 `intentHash`）。 */
function byKindThenId(a: Cancelable, b: Cancelable): number {
  if (a.target.kind !== b.target.kind) return a.target.kind === "order" ? -1 : 1;
  return idOf(a.target) - idOf(b.target);
}

function pickLabel(pick: CancelPick): string {
  if ("oid" in pick) return `oid ${String(pick.oid)}`;
  if ("cloid" in pick) return `cloid ${pick.cloid}`;
  return `twapId ${String(pick.twapId)}`;
}

function matches(pick: CancelPick, item: Cancelable): boolean {
  if (!pick.coins.has(item.target.coin)) return false;
  if ("oid" in pick) return item.target.kind === "order" && item.target.oid === pick.oid;
  if ("cloid" in pick)
    return item.cloid !== null && item.cloid.toLowerCase() === pick.cloid.toLowerCase();
  return item.target.kind === "twap" && item.target.twapId === pick.twapId;
}

/**
 * 「逐笔 / all」→ 快照。`all` 只收此刻 `open` 里的（之后新挂的单不在快照里，批准时也不会被撤）；点名的任何一项此刻不在
 * 挂单里（已成交 / 已撤 / coin 对不上）即整单不建。部署重试可忽略已结束的目标，只撤仍挂着的同批订单。
 */
export function snapshotCancel(
  open: readonly Cancelable[],
  selection: CancelSelection,
  asOf: string,
  ignoreMissing = false,
): CancelSnapshot {
  let chosen: Cancelable[];
  if (selection.all) {
    chosen = open.filter(
      (item) =>
        (selection.coins === null || selection.coins.has(item.target.coin)) &&
        (selection.marketType === null || item.target.marketType === selection.marketType),
    );
    if (chosen.length === 0) return { ok: false, error: "no_open_orders" };
  } else {
    const missing: string[] = [];
    const picked = new Map<string, Cancelable>();
    for (const pick of selection.picks) {
      const item = open.find((candidate) => matches(pick, candidate));
      if (item === undefined) missing.push(pickLabel(pick));
      else picked.set(`${item.target.kind}:${String(idOf(item.target))}`, item);
    }
    if (missing.length > 0 && (!ignoreMissing || picked.size === 0))
      return { ok: false, error: "order_not_open", missing };
    chosen = [...picked.values()];
  }
  chosen.sort(byKindThenId);
  return {
    ok: true,
    targets: chosen.map((item) => item.target),
    preview: { asOf, rows: chosen.map((item) => item.row) },
  };
}

/** 撤单 action 对这一项的逐笔回执：`success` / HL 的 error 原句 / 没有回执（结果未知、驱逐后回读）。 */
export type CancelAck =
  { readonly kind: "success" } | { readonly kind: "error"; readonly message: string } | null;

/** 按 oid 回读到的订单（`orderStatus`）。 */
export interface CancelReadBackOrder {
  readonly status: string;
  readonly origSz: string;
  readonly sz: string;
  /** 状态变更时刻（毫秒）。 */
  readonly statusTimestamp: number;
}

/** 回读到的 TWAP：`twapHistory` 该 twapId 最新一条事件 + 子单累计成交量。 */
export interface CancelReadBackTwap {
  readonly status: string;
  /** 事件时刻（毫秒）。 */
  readonly timeMs: number;
  readonly executedSize: string;
}

/** 已成交量 = 原始量 − 剩余量（0 → "0"）。 */
function filledOf(order: CancelReadBackOrder): string {
  const filled = safeBN(order.origSz).minus(safeBN(order.sz));
  return filled.gt(0) ? filled.toFixed() : "0";
}

/**
 * 挂单一项的结论。有回执时以回执定「是不是这次撤的」，回读只补成交量与已不在挂单的原因；没有回执（结果未知 / 驱逐后）按
 * 回读的状态时刻是否在提交之后判。
 */
export function classifyCancelledOrder(
  id: number,
  ack: CancelAck,
  readBack: CancelReadBackOrder | null,
  submittedAtMs: number,
): HlCancelTargetOutcome {
  const outcome = (
    status: HlCancelTargetOutcome["status"],
    filledSize: string | null,
  ): HlCancelTargetOutcome => ({
    kind: "order",
    id,
    status,
    filledSize,
    hlStatus: readBack?.status ?? null,
  });
  if (readBack === null)
    return ack?.kind === "success" ? outcome("cancelled", null) : outcome("unknown", null);
  const filled = filledOf(readBack);
  switch (readBack.status) {
    case "open":
      return outcome("still_open", filled);
    case "filled":
      return outcome("filled", readBack.origSz);
    case "triggered":
      return outcome("triggered", filled);
    case "canceled": {
      const ours =
        ack === null ? readBack.statusTimestamp >= submittedAtMs : ack.kind === "success";
      return outcome(ours ? "cancelled" : "already_cancelled", filled);
    }
    default:
      // 其余都是 HL 自己终止的（`marginCanceled` / `reduceOnlyCanceled` / `siblingFilledCanceled` / `scheduledCancel` /
      // `…Rejected` …）：撤之前就已不在挂单里
      return outcome("already_cancelled", filled);
  }
}

/**
 * TWAP 一项的结论（`twapHistory` 状态：`activated` / `terminated` / `finished` / `error`）。`terminated` = 被撤：有回执以回执定
 * 是不是这次撤的，没有回执按事件时刻；`finished` = 撤之前已跑完。
 */
export function classifyCancelledTwap(
  id: number,
  ack: CancelAck,
  readBack: CancelReadBackTwap | null,
  submittedAtMs: number,
): HlCancelTargetOutcome {
  const outcome = (status: HlCancelTargetOutcome["status"]): HlCancelTargetOutcome => ({
    kind: "twap",
    id,
    status,
    filledSize: readBack?.executedSize ?? null,
    hlStatus: readBack?.status ?? null,
  });
  if (readBack === null) return outcome(ack?.kind === "success" ? "cancelled" : "unknown");
  switch (readBack.status) {
    case "activated":
    case "waitingForTrigger":
      return outcome(ack?.kind === "success" ? "cancelled" : "still_open");
    case "finished":
      return outcome("filled");
    case "terminated": {
      // twapHistory 的 time 精度是秒：同一秒内的终止也算这次撤的
      const ours = ack === null ? readBack.timeMs >= submittedAtMs - 1_000 : ack.kind === "success";
      return outcome(ours ? "cancelled" : "already_cancelled");
    }
    default:
      return outcome(ack?.kind === "success" ? "cancelled" : "already_cancelled");
  }
}

/** 给模型的一句话：各结论计数（不含地址）。 */
export function describeCancelOutcomes(targets: readonly HlCancelTargetOutcome[]): string {
  const count = (status: HlCancelTargetOutcome["status"]) =>
    targets.filter((target) => target.status === status).length;
  const partial = targets.filter(
    (target) =>
      target.status === "cancelled" &&
      target.filledSize !== null &&
      safeBN(target.filledSize).gt(0),
  ).length;
  const parts = [
    `${String(count("cancelled"))} cancelled${partial > 0 ? ` (${String(partial)} after a partial fill)` : ""}`,
    ...(count("filled") > 0 ? [`${String(count("filled"))} had already filled`] : []),
    ...(count("already_cancelled") > 0
      ? [`${String(count("already_cancelled"))} had already been cancelled`]
      : []),
    ...(count("triggered") > 0 ? [`${String(count("triggered"))} had already triggered`] : []),
    ...(count("still_open") > 0 ? [`${String(count("still_open"))} are still open`] : []),
    ...(count("unknown") > 0
      ? [`${String(count("unknown"))} could not be confirmed (check hl__get_orders)`]
      : []),
  ];
  return `${parts.join(", ")}. Per-order results are in targets.`;
}
