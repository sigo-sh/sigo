import BigNumber from "bignumber.js";

import type { DeploymentEvent } from "../entities/deployment";
import type { ClosedTrade, Fill } from "../ledger/records";
import type { LiveAccountFill, LiveAccountFunding, LiveAccountPosition } from "./account";
import { orderAccountFills } from "./fillOrder";
import { LIVE_FLOOR_STOP_ID } from "./floor";
import type { LiveLedger } from "./ledger";

// 实盘对账（SIGLA-2045，spec §11.5）：Bot 写管线只拿得到下单那一刻的回执，之后交易所上的成交（限价开仓、止盈止损、追踪止损）
// 由这里按 HL 成交明细记进本部署的账本。成交按 oid 归属；本账户被强平的成交按强平记账（SIGLA-2048）；其余不是本部署单子的
// 成交交给调用方判仓位偏差，这里不碰。

export interface LiveReconcileInput {
  /** 委托绑定的主账户：认强平成交是不是本账户的。 */
  readonly master: string;
  readonly coin: string;
  /** HL `userFillsByTime`：全部币的成交，这里只认本部署的币。 */
  readonly fills: readonly LiveAccountFill[];
  /** HL `userFunding`：全部币的整点资金费。 */
  readonly funding: readonly LiveAccountFunding[];
}

export interface LiveReconcileResult {
  readonly events: DeploymentEvent[];
  /** 本部署的币上、但不属于本部署任何单子的成交（所有者手动交易、别的工具）。 */
  readonly unexplained: readonly LiveAccountFill[];
  /** 本部署的仓位被强平了（哪怕只强平了一部分）：部署要停止（spec §11.5）。 */
  readonly liquidated: boolean;
  /** 交易所上的保底止损成交了（SIGLA-2270）：等于回撤上限触发，部署要停止。 */
  readonly floorHit: boolean;
}

/** 回执已记、还没对上 HL 实收（手续费是暂记数）的单子 oid：停止后据此补对账（SIGLA-2322）。 */
export function unmatchedReceiptOids(ledger: LiveLedger): ReadonlySet<number> {
  return new Set(
    ledger
      .snapshot()
      .knownOrders.filter((order) => ledger.unmatchedRecordedSize(order).gt(0))
      .map((order) => order.oid),
  );
}

/** 对账发现要按风控停止的原因：被强平优先，其次保底止损成交（= 回撤上限触发，SIGLA-2270）；都没有为 null。 */
export function riskStopOf(found: {
  readonly liquidated: boolean;
  readonly floorHit: boolean;
}): "liquidated" | "drawdown" | null {
  if (found.liquidated) return "liquidated";
  return found.floorHit ? "drawdown" : null;
}

export function reconcileLiveFills(
  ledger: LiveLedger,
  input: LiveReconcileInput,
): LiveReconcileResult {
  const events: DeploymentEvent[] = [];
  const unexplained: LiveAccountFill[] = [];
  let liquidated = false;
  let floorHit = false;
  // 先筛出还没对过的成交与资金费（全部币）：游标随全部币前进，别的币上的成交下次不再重拉重算。整点资金费各币同一时刻，
  // 所以统一筛完再推游标，不能逐笔推。
  const freshFills = input.fills.filter((fill) => !ledger.isReconciled(fill));
  const fundingCursor = ledger.snapshot().fundingCursor;
  const freshFunding = input.funding.filter(
    (funding) => fundingCursor === undefined || funding.time > fundingCursor,
  );
  // 本部署的币按时间合成一条时间线：每笔资金费按结算那一刻本部署的仓位归属（同一时刻先结资金费）
  const timeline = [
    ...freshFunding
      .filter((funding) => funding.coin === input.coin)
      .map((funding) => ({ kind: "funding" as const, time: funding.time, funding })),
    ...orderAccountFills(freshFills.filter((fill) => fill.coin === input.coin)).map((fill) => ({
      kind: "fill" as const,
      time: fill.time,
      fill,
    })),
  ].sort((a, b) => a.time - b.time);
  for (const entry of timeline) {
    if (entry.kind === "funding") {
      ledger.settleFunding({
        usdc: new BigNumber(entry.funding.usdc),
        szi: new BigNumber(entry.funding.szi),
      });
      continue;
    }
    if (liquidatedUserIs(entry.fill, input.master))
      liquidated = settleLiquidation(ledger, entry.fill, events, unexplained) || liquidated;
    else
      floorHit =
        settleFill(ledger, entry.fill, events, unexplained) === LIVE_FLOOR_STOP_ID || floorHit;
  }
  for (const fill of freshFills) ledger.markReconciled(fill);
  if (freshFunding.length > 0)
    ledger.advanceFundingCursor(Math.max(...freshFunding.map((funding) => funding.time)));
  return { events, unexplained, liquidated, floorHit };
}

/**
 * 把仓位偏差记进账本、对到 `target`（SIGLA-2048，spec §11.5）：所有者选「按实际仓位继续」时 `target` 是交易所上的实际仓位；
 * 偏差中停止时是交易所上本部署还剩的那份。攒下的手动成交只回放能解释这段偏差的最近那段（更早的手动开了又平，与本部署无关），
 * 按 HL 成交价与手续费记账，部署页的数字和 HL 一致：反向的先平本部署的仓位，同向（或平完还有剩）并入 / 开出。回放完还对不上
 * 的残差（成交解释不了，极少见）直接对齐到 `target`，不记盈亏。
 */
export function bookLiveDrift(
  ledger: LiveLedger,
  input: {
    readonly manualFills: readonly LiveAccountFill[];
    readonly target: LiveAccountPosition;
    readonly time: number;
  },
): DeploymentEvent[] {
  const from = ledger.signedSize();
  const to = new BigNumber(input.target.size);
  const events: DeploymentEvent[] = [];
  for (const fill of explainingFills(input.manualFills, to.minus(from))) {
    const closing = BigNumber.min(new BigNumber(fill.sz), ledger.closeableSize(fill.side));
    const { part, rest } = split(fill, closing);
    for (const [leg, reduceOnly] of [
      [part, true],
      [rest, false],
    ] as const) {
      if (leg.size.isZero()) continue;
      const exchange = { ...leg, side: fill.side, price: new BigNumber(fill.px), time: fill.time };
      pushSettled(events, fill.time, ledger.settleForeignFill(exchange, "manual", reduceOnly));
    }
  }
  if (!ledger.signedSize().eq(to))
    ledger.alignPosition({ size: to, entryPrice: input.target.entryPrice }, input.time);
  events.push({ kind: "drift_settled", time: input.time, from: from.toFixed(), to: to.toFixed() });
  return events;
}

/**
 * 能解释这段偏差（有符号数量 `delta`）的最近那段手动成交：按时间排好，从最新往前累加，第一次凑够 `delta` 就截在那里；
 * 凑不出（成交明细晚到、或别的原因）就全部回放，残差交给对齐。
 */
function explainingFills(
  manualFills: readonly LiveAccountFill[],
  delta: BigNumber,
): readonly LiveAccountFill[] {
  if (delta.isZero()) return [];
  const fills = orderAccountFills(manualFills);
  let net = new BigNumber(0);
  for (let index = fills.length - 1; index >= 0; index -= 1) {
    const fill = fills[index]!;
    net = net.plus(fill.side === "buy" ? fill.sz : new BigNumber(fill.sz).negated());
    if (net.eq(delta)) return fills.slice(index);
  }
  return fills;
}

/**
 * 攒下的手动成交里，oid 现在认得出是本部署单子的（结果不明的单子查清了，SIGLA-2049）：改按单子记账。返回事件与剩下的手动成交。
 */
export function settleKnownFills(
  ledger: LiveLedger,
  manualFills: readonly LiveAccountFill[],
): { readonly events: DeploymentEvent[]; readonly manualFills: readonly LiveAccountFill[] } {
  const events: DeploymentEvent[] = [];
  const left: LiveAccountFill[] = [];
  for (const fill of orderAccountFills(manualFills)) {
    if (ledger.findOrder(fill.oid) === undefined) left.push(fill);
    else settleFill(ledger, fill, events, left);
  }
  return { events, manualFills: left };
}

/** 这笔是本账户被强平的成交（对手方的成交也带强平标记，写的是被强平的那个人）。HL 地址大小写不敏感。 */
function liquidatedUserIs(fill: LiveAccountFill, master: string): boolean {
  return fill.liquidatedUser?.toLowerCase() === master.toLowerCase();
}

/** 按比例拆一笔成交：`part` 是前一段（先乘后除），余下的（总额减前一段，分毫不差）归后一段。 */
function split(fill: LiveAccountFill, partSize: BigNumber) {
  const size = new BigNumber(fill.sz);
  const fee = new BigNumber(fill.fee);
  const builderFee = new BigNumber(fill.builderFee);
  const part = {
    size: partSize,
    fee: fee.times(partSize).div(size),
    builderFee: builderFee.times(partSize).div(size),
  };
  const rest = {
    size: size.minus(partSize),
    fee: fee.minus(part.fee),
    builderFee: builderFee.minus(part.builderFee),
  };
  return { part, rest };
}

/**
 * 把一笔本部署币上的成交记进账本；不是本部署单子的（或超出本部署仓位的那部分）交给偏差判定。交易所上新成交了本部署那份时
 * 返回这笔记到了哪条声明上（认保底止损用），其余为 null。
 */
function settleFill(
  ledger: LiveLedger,
  fill: LiveAccountFill,
  events: DeploymentEvent[],
  unexplained: LiveAccountFill[],
): string | null {
  const order = ledger.findOrder(fill.oid);
  if (order === undefined) {
    if (ledger.canBookReversalClose(fill.side, fill.sz, fill.startPosition)) {
      const { part } = split(fill, new BigNumber(fill.sz));
      pushSettled(
        events,
        fill.time,
        ledger.settleForeignFill(
          { ...part, side: fill.side, price: new BigNumber(fill.px), time: fill.time },
          "manual",
          true,
        ),
      );
      return null;
    }
    unexplained.push(fill);
    return null;
  }
  // 回执已记进仓位的那部分只修正手续费；超出的部分才是交易所上新发生的成交
  const recorded = BigNumber.min(new BigNumber(fill.sz), ledger.unmatchedRecordedSize(order));
  const { part: covered, rest: fresh } = split(fill, recorded);
  if (covered.size.gt(0)) {
    ledger.matchRecordedFill(order, covered);
    events.push({
      kind: "fee_reconciled",
      time: fill.time,
      intentId: order.intentId,
      oid: fill.oid,
      size: covered.size.toFixed(),
      hlFee: covered.fee.minus(covered.builderFee).toFixed(),
      builderFee: covered.builderFee.toFixed(),
    });
  }
  if (fresh.size.isZero()) return null;
  const start = startAfter(fill, recorded);
  // 离场单按账户全仓平掉时（所有者手动加过仓），只有本部署那份是本部署的
  const own = ownShare(
    {
      ...fill,
      sz: fresh.size.toFixed(),
      fee: fresh.fee.toFixed(),
      builderFee: fresh.builderFee.toFixed(),
      ...start,
    },
    ledger.settleableSize(order, fill.side, start.startPosition),
    unexplained,
  );
  if (own === null) {
    ledger.observeUnattributedBreakoutFill(order, fresh.size.toFixed());
    return null;
  }
  for (const leg of ledger.settleExchangeFill(order, own)) pushSettled(events, fill.time, leg);
  return order.intentId;
}

/**
 * 本账户被强平：只平掉本部署那份仓位（账户该币仓位比本部署大时，多出来的是所有者手动加的，交给偏差判定）。返回本部署的
 * 仓位有没有被强平。
 */
function settleLiquidation(
  ledger: LiveLedger,
  fill: LiveAccountFill,
  events: DeploymentEvent[],
  unexplained: LiveAccountFill[],
): boolean {
  const own = ownShare(fill, ledger.closeableSize(fill.side), unexplained);
  if (own === null) return false;
  pushSettled(events, fill.time, ledger.settleForeignFill(own, "liquidation", true));
  return true;
}

/** 一笔成交里最多 `available` 归本部署（手续费按量拆），多出来的交给偏差判定；一点都不归本部署时为 null。 */
function ownShare(fill: LiveAccountFill, available: BigNumber, unexplained: LiveAccountFill[]) {
  const size = new BigNumber(fill.sz);
  const ownSize = BigNumber.min(size, available);
  const { part: own, rest: excess } = split(fill, ownSize);
  if (excess.size.gt(0))
    unexplained.push({
      ...fill,
      sz: excess.size.toFixed(),
      fee: excess.fee.toFixed(),
      builderFee: excess.builderFee.toFixed(),
      ...startAfter(fill, ownSize),
    });
  if (ownSize.isZero()) return null;
  return { ...own, side: fill.side, price: new BigNumber(fill.px), time: fill.time };
}

/** 拆成交后，剩余腿从前一腿成交后的仓位开始。 */
function startAfter(fill: LiveAccountFill, size: BigNumber): { startPosition?: string } {
  if (fill.startPosition === undefined) return {};
  const start = new BigNumber(fill.startPosition);
  return { startPosition: (fill.side === "buy" ? start.plus(size) : start.minus(size)).toFixed() };
}

function pushSettled(
  events: DeploymentEvent[],
  time: number,
  settled: { readonly fill: Fill; readonly trade: ClosedTrade | null },
): void {
  events.push({ kind: "fill", time, fill: settled.fill });
  if (settled.trade !== null) events.push({ kind: "trade", time, trade: settled.trade });
}
