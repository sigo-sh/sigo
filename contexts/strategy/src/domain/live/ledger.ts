import BigNumber from "bignumber.js";

import { bookTakeProfitTier, type TakeProfitPlan } from "../calculators/takeProfitTiers";
import type { FillSide } from "../ledger/fills";
import {
  restorePosition,
  snapshotPosition,
  type ClosedPositionTimes,
  type LedgerSnapshot,
  type RestingExit,
  type StoredPosition,
} from "../ledger/ledgerSnapshot";
import { freeMarginOutside, partialCloseFeesAfterReduce } from "../ledger/margin";
import {
  closedTrade,
  excursionSegmentAfterAdd,
  positionPnl,
  scaledPriorExcursions,
  type ClosedTrade,
  type Fill,
  type FillTrigger,
  type OpenPosition,
} from "../ledger/records";
import type { Direction, ExitIntent } from "../signal/dsl";
import type { SignalLedgerView } from "../signal/runtime";
import type { LivePlannedAction } from "./planner";
import type { LiveBreakout, LiveWriteOutcome, LiveWriteRequest } from "./write";

export interface LiveOrder {
  readonly intentId: string;
  readonly role: "entry" | "close" | "tp" | "sl" | "trailing";
  readonly oid: number;
  readonly cloid: string | null;
  /** 早期快照的突破市价标记。 */
  readonly trigger?: "stop";
  readonly breakout?: LiveBreakout;
  readonly takeProfitTier?: LivePlannedAction["takeProfitTier"];
  /** 回执确认的成交量，等 HL 成交明细按 oid 记账。 */
  readonly awaitingFill?: string;
  /** 下单回执已记进仓位的成交量；对账时这部分只修正手续费，不重复改仓位（SIGLA-2045）。 */
  readonly recordedSize?: string;
  /** 回执暂记的手续费（Bot 回执不带时为 0），对账时换成 HL 实收。 */
  readonly recordedFee?: string;
  /** 已和 HL 成交明细对上的回执成交量。 */
  readonly matchedSize?: string;
  /** 挂单的原始数量（限价单）；部分成交时据此判断交易所上还挂着多少。缺省 = 不知道，第一笔成交即视为结束。 */
  readonly size?: string;
  /** 交易所上已成交（对账记进来的）数量。 */
  readonly filledSize?: string;
}

/** 交易所上的一笔成交（按 HL 成交明细，或下单回执）。 */
export interface LiveExchangeFill {
  readonly side: FillSide;
  readonly size: BigNumber;
  readonly price: BigNumber;
  /** 总手续费（含 builder fee）。 */
  readonly fee: BigNumber;
  readonly builderFee: BigNumber;
  readonly time: number;
}

/**
 * 不是本部署挂的单的成交（SIGLA-2048）：本账户被强平（同模拟账本的单子 id）、所有者手动下的单（仓位偏差后补记）。同时当成交
 * 记录上的单子 id 与成交方式；从空仓手动开出的仓位也用 `manual` 当 entry id。
 */
export type ForeignFillKind = "liquidation" | "manual";

export interface LiveLedgerSnapshot {
  readonly initialCapital: string;
  /** 价差盈亏，费用另计，避免重复扣账。 */
  readonly realizedPnl: string;
  /** 总手续费（HL 的 `fee` 已含 builder fee）。 */
  readonly fees: string;
  /** `fees` 里归 builder 的那部分，只用于分开展示（SIGLA-2045）；旧快照缺省为 0。 */
  readonly builderFees?: string;
  /** SIGLA-2045 从 HL 对账补入，正数表示收到。 */
  readonly funding: string;
  readonly position: StoredPosition | null;
  readonly lastClosedPosition?: ClosedPositionTimes;
  readonly orders: readonly LiveOrder[];
  /** 包括已成交 / 已撤的归属映射，供后续按 HL userFills 补手续费和成交对账。 */
  readonly knownOrders: readonly LiveOrder[];
  readonly exits: readonly RestingExit[];
  readonly takeProfitPlan?: TakeProfitPlan;
  readonly takeProfitRetryAfter?: Readonly<Record<string, number>>;
  /** 反手旧仓提前离场，已成交新仓需要减到原定数量。 */
  readonly breakoutRepair?: { readonly entryId: string; readonly targetSize: string };
  /** 同一分钟重入时不以同一个 Bot 幂等键发出不同的撤单或修正数量。 */
  readonly breakoutSync?: { readonly repair?: number; readonly cancel?: number };
  /** 成交明细对到哪了：最后一笔的时刻，以及这一毫秒里已处理过的 tid（拉取起点含在内，靠它去重）。 */
  readonly fillCursor?: { readonly time: number; readonly tids: readonly number[] };
  /**
   * 挂上了仓位级止盈止损、但回执不带 oid（HL 回 `waitingForTrigger`）：记下两边各对应哪条离场声明，等分钟对账用
   * `frontendOpenOrders` 认领 oid（SIGLA-2045）。
   */
  readonly unclaimedTpsl?: { readonly tp: string | null; readonly sl: string | null };
  /** 已结过的最后一笔整点资金费时刻。 */
  readonly fundingCursor?: number;
  /**
   * 撤过单、还没经分钟对账核对仓位（SIGLA-2269）：撤单回执不带撤之前成交了多少，核对过之前不算空闲（`isLiveIdle`），免得漏记的
   * 成交到下一根收盘才发现、这期间没有离场单保护。
   */
  readonly cancelsUnchecked?: true;
  /** 已确认挂到交易所的离场声明；相同声明不重挂，以免重置追踪极值。 */
  readonly protection: { readonly tpsl: string | null; readonly trailing: string | null };
  /**
   * 当前仓位的追踪止损激活价（取整后）已被越过（SIG-205）：收盘价越过、或 Bot 以激活价已越过拒单时记下。之后重挂这张追踪止损
   *（加减仓后数量变了）不带激活价，免得被拒。仓位没了即作废。
   */
  readonly trailingActivated?: string;
}

export function emptyLiveLedger(initialCapital: string): LiveLedgerSnapshot {
  return {
    initialCapital,
    realizedPnl: "0",
    fees: "0",
    funding: "0",
    position: null,
    orders: [],
    knownOrders: [],
    exits: [],
    protection: { tpsl: null, trailing: null },
  };
}

export function activeLiveExits(ledger: LiveLedgerSnapshot): readonly ExitIntent[] {
  const { exits, position } = ledger;
  return position === null
    ? []
    : exits.filter(
        (exit) =>
          exit.fromEntry === position.entryId &&
          (exit.pendingDirection === undefined || exit.pendingDirection === position.direction),
      );
}

/** 本部署的回执账本，永不拿模拟成交或账户总余额充当实际成交。 */
export class LiveLedger {
  private state: LiveLedgerSnapshot;

  constructor(state: LiveLedgerSnapshot) {
    this.state = state;
  }

  snapshot(): LiveLedgerSnapshot {
    return this.state;
  }

  equity(mark: string): BigNumber {
    const { position } = this.state;
    const unrealized =
      position === null
        ? new BigNumber(0)
        : positionPnl(restorePosition(position), new BigNumber(mark));
    return this.cash().plus(unrealized);
  }

  private builderFees(): BigNumber {
    return new BigNumber(this.state.builderFees ?? "0");
  }

  private cash(): BigNumber {
    return new BigNumber(this.state.initialCapital)
      .plus(this.state.realizedPnl)
      .minus(this.state.fees)
      .plus(this.state.funding);
  }

  /**
   * 本仓之外的可用保证金（SIG-205 加仓的购买力基数）：现金 − 本仓逐仓保证金，口径同回测账本（`isolatedPositionMargin`）。只是
   * 规划用的估计，HL 按实际可用余额收单。
   */
  freeMargin(leverage: BigNumber): BigNumber {
    const { position } = this.state;
    return freeMarginOutside(
      this.cash(),
      position === null ? null : restorePosition(position),
      leverage,
    );
  }

  view(mark: string): SignalLedgerView {
    const { position, lastClosedPosition } = this.state;
    return {
      position,
      equity: this.equity(mark).toFixed(),
      // 同 `ensureLiveExitOrders`：交易所上的仓位级止盈止损按这些声明挂（SIG-199）
      exits: activeLiveExits(this.state),
      lastOpenTime: position?.entryTime ?? lastClosedPosition?.entryTime ?? null,
      lastCloseTime: lastClosedPosition?.exitTime ?? null,
    };
  }

  /** 复用已有查询投影；不会调用 SimulatedAccount 撮合。 */
  accountSnapshot(): LedgerSnapshot {
    return {
      cash: this.cash().toFixed(),
      position: this.state.position,
      fees: {
        hl: new BigNumber(this.state.fees).minus(this.builderFees()).toFixed(),
        builder: this.builderFees().toFixed(),
      },
      funding: this.state.funding,
      limitEntries: [],
      exits: [],
      armed: [],
    };
  }

  declare(intent: ExitIntent, reverseInto?: Direction): void {
    const { position } = this.state;
    const pending =
      reverseInto !== undefined &&
      intent.takeProfitTiers !== undefined &&
      (position?.entryId !== intent.fromEntry || position.direction !== reverseInto);
    // 同离场 ID 的旧仓止损和待反手的声明各有归属，分别替换。
    const exits = this.state.exits.filter((exit) => {
      if (exit.id !== intent.id) return true;
      if (pending) return exit.pendingDirection === undefined;
      return intent.adjusted === true && exit.pendingDirection !== undefined;
    });
    this.state = {
      ...this.state,
      exits: [...exits, pending ? { ...intent, pendingDirection: reverseInto } : intent],
    };
  }

  cancelDeclaration(id: string): void {
    this.state = { ...this.state, exits: this.state.exits.filter((exit) => exit.id !== id) };
  }

  /** 撤单获确认后忘掉 oid，拒绝时保留。已对账确认终态的单无需再标记 `cancelsUnchecked`。 */
  cancelOrders(oids: readonly number[], reconciled = false): void {
    const orders = this.state.orders.filter((order) => !oids.includes(order.oid));
    this.state =
      orders.length === this.state.orders.length
        ? this.state
        : { ...this.state, orders, ...(reconciled ? {} : { cancelsUnchecked: true }) };
  }

  /** 分钟对账核对过仓位（对不上已拉了成交明细）：撤单前的成交都记进来了，清掉 `cancelsUnchecked`。返回之前有没有。 */
  markCancelsChecked(): boolean {
    const { cancelsUnchecked, ...rest } = this.state;
    if (cancelsUnchecked === undefined) return false;
    this.state = rest;
    return true;
  }

  /** 记下当前仓位的追踪止损激活价已越过（`reachedTrailingActivation` / Bot 拒单）。 */
  markTrailingActivated(activationPx: string): void {
    if (this.state.position === null || this.state.trailingActivated === activationPx) return;
    this.state = { ...this.state, trailingActivated: activationPx };
  }

  setTakeProfitPlan(plan: TakeProfitPlan | undefined): void {
    if (this.state.takeProfitPlan === plan) return;
    const { takeProfitPlan: _previous, ...rest } = this.state;
    this.state = plan === undefined ? rest : { ...rest, takeProfitPlan: plan };
  }

  delayTakeProfit(key: string, now: number): void {
    const current = Object.entries(this.state.takeProfitRetryAfter ?? {}).filter(
      ([, until]) => until > now,
    );
    this.state = {
      ...this.state,
      takeProfitRetryAfter: {
        ...Object.fromEntries(current),
        [key]: now + 5 * 60_000,
      },
    };
  }

  protect(kind: "tpsl" | "trailing", signature: string | null): void {
    this.state = { ...this.state, protection: { ...this.state.protection, [kind]: signature } };
  }

  rest(order: LiveOrder): void {
    this.state = {
      ...this.state,
      orders: [...this.state.orders.filter((old) => old.oid !== order.oid), order],
      knownOrders: [...this.state.knownOrders.filter((old) => old.oid !== order.oid), order],
    };
  }

  fill(
    request: LiveWriteRequest,
    intentId: string,
    reason: string | null,
    receipt: Extract<LiveWriteOutcome, { status: "filled" | "partially_filled" }>,
    time: number,
  ): { fill: Fill; trade: ClosedTrade | null } {
    const action = request.action;
    if (action.kind !== "order")
      throw new Error("only an order receipt can update the fill ledger");
    const size = positive(receipt.filledSize);
    const price = positive(receipt.avgPx);
    // shortcut: Bot 的 order 回执不含实收手续费，缺省记 0，SIGLA-2045 用 userFills 补齐。
    const fee = new BigNumber(receipt.fee ?? "0");
    if (!fee.isFinite() || size.gt(action.size)) throw new Error("invalid live fill receipt");
    const order: LiveOrder = {
      intentId,
      oid: receipt.oid,
      cloid: receipt.cloid,
      role: action.reduceOnly ? "close" : "entry",
      recordedSize: size.toFixed(),
      recordedFee: fee.toFixed(),
    };
    // 落在已有同向仓位上的非只减仓回执就是一次加仓（SIG-205）；突破反手（SIG-204）是反方向的，不算
    const held = this.state.position;
    const adding =
      !action.reduceOnly &&
      held !== null &&
      held.direction === (action.side === "buy" ? "long" : "short");
    const settled = this.settle(
      { side: action.side, size, price, fee, builderFee: new BigNumber(0), time },
      {
        order,
        intentId,
        reduceOnly: action.reduceOnly,
        reason,
        trigger: TRIGGER_OF[action.type],
        adding,
      },
    );
    const position = this.state.position;
    if (adding && position !== null)
      this.state = { ...this.state, position: { ...position, adds: (position.adds ?? 0) + 1 } };
    return settled;
  }

  /** 仓位级止盈止损挂上了但还不知道 oid：等认领。 */
  awaitTpslClaim(roles: { readonly tp: string | null; readonly sl: string | null }): void {
    this.state = { ...this.state, unclaimedTpsl: roles };
  }

  /**
   * 用交易所上挂着的仓位级止盈止损认领 oid；对应不上声明的那边不认。替换是先挂新的再撤旧的（SIG-199），撤旧单没成或还没撤时
   * 两对并存：账本已知的单号（旧的那对、历史单子）一律不认，只认新出现的。
   */
  claimTpsl(triggers: readonly { readonly oid: number; readonly role: "tp" | "sl" }[]): void {
    const unclaimed = this.state.unclaimedTpsl;
    if (unclaimed === undefined) return;
    const left = { ...unclaimed };
    for (const trigger of triggers) {
      if (this.findOrder(trigger.oid) !== undefined) continue;
      const intentId = left[trigger.role];
      if (intentId === null) continue;
      this.rest({ intentId, role: trigger.role, oid: trigger.oid, cloid: null });
      left[trigger.role] = null;
    }
    // 交易所上还没出现的那边留着，下一分钟再认
    const { unclaimedTpsl: _previous, ...rest } = this.state;
    this.state = left.tp === null && left.sl === null ? rest : { ...rest, unclaimedTpsl: left };
  }

  /** 已经结束的本部署单子（结果不明后查清的，SIGLA-2049）：只记归属，对账时按 oid 把它的成交记进来。 */
  recordFinishedOrder(order: LiveOrder): void {
    this.state = {
      ...this.state,
      knownOrders: [...this.state.knownOrders.filter((old) => old.oid !== order.oid), order],
    };
  }

  /** 本部署挂着的、属于这些角色的单子的 oid。 */
  restingOids(roles: readonly LiveOrder["role"][]): number[] {
    return this.state.orders
      .filter((order) => roles.includes(order.role))
      .map((order) => order.oid);
  }

  /** 按 oid 找本部署的单子（挂着的优先，其次历史）。 */
  findOrder(oid: number): LiveOrder | undefined {
    return [...this.state.orders, ...this.state.knownOrders].find((known) => known.oid === oid);
  }

  /** 账本记录的有符号仓位（多正空负）。 */
  signedSize(): BigNumber {
    const position = this.state.position;
    if (position === null) return new BigNumber(0);
    const size = new BigNumber(position.size);
    return position.direction === "long" ? size : size.negated();
  }

  /**
   * 这张单子的一笔交易所成交，最多有多少能记进本部署：开仓单只能开在空仓或同一张开仓单的仓位上；离场单最多平掉本部署的
   * 仓位（按账户全仓平掉时多出来的是所有者手动加的）。记不进的交给偏差判定。
   */
  settleableSize(order: LiveOrder, side: FillSide, startPosition?: string): BigNumber {
    const position = this.state.position;
    const direction = side === "buy" ? "long" : "short";
    const reversal = reversalRemaining(order);
    if (reversal.gt(0)) {
      if (startPosition !== undefined && !this.signedSize().eq(startPosition))
        return new BigNumber(0);
      const closeable = this.closeableSize(side);
      if (closeable.gt(0)) return new BigNumber(closeable.lte(reversal) ? Infinity : 0);
    }
    if (order.role === "entry") {
      return position === null ||
        (position.entryId === order.intentId && position.direction === direction)
        ? new BigNumber(Infinity)
        : new BigNumber(0);
    }
    if (
      order.takeProfitTier !== undefined &&
      position?.entryTime !== order.takeProfitTier.entryTime
    )
      return new BigNumber(0);
    return this.closeableSize(side);
  }

  /** 只接管被 HL 成交前仓位证明属于旧仓、且被待反手单依赖的手动减仓。 */
  canBookReversalClose(side: FillSide, size: string, startPosition: string | undefined): boolean {
    const closeable = this.closeableSize(side);
    return (
      startPosition !== undefined &&
      this.signedSize().eq(startPosition) &&
      new BigNumber(size).gt(0) &&
      closeable.gte(size) &&
      this.state.orders.some(
        (order) => order.breakout?.side === side && reversalRemaining(order).gte(closeable),
      )
    );
  }

  breakoutRepair(): { readonly size: string; readonly side: FillSide } | null {
    const { position, breakoutRepair } = this.state;
    if (position === null || breakoutRepair?.entryId !== position.entryId) return null;
    const excess = new BigNumber(position.size).minus(breakoutRepair.targetSize);
    return excess.gt(0)
      ? { size: excess.toFixed(), side: position.direction === "long" ? "sell" : "buy" }
      : null;
  }

  markBreakoutSync(kind: "repair" | "cancel", minute: number): void {
    this.state = { ...this.state, breakoutSync: { ...this.state.breakoutSync, [kind]: minute } };
  }

  hasAwaitingBreakoutFill(): boolean {
    return this.state.knownOrders.some((order) => order.awaitingFill !== undefined);
  }

  expectBreakoutFill(order: LiveOrder): void {
    if (order.breakout === undefined || order.size === undefined) return;
    if (new BigNumber(order.filledSize ?? "0").lt(order.size))
      this.updateTrackedOrder({ ...order, awaitingFill: order.size });
  }

  observeUnattributedBreakoutFill(order: LiveOrder, size: string): void {
    if (order.breakout === undefined) return;
    this.updateTrackedOrder(
      withFilledSize(order, new BigNumber(order.filledSize ?? "0").plus(size)),
    );
  }

  private updateTrackedOrder(order: LiveOrder): void {
    this.state = {
      ...this.state,
      orders: this.state.orders.map((known) => (known.oid === order.oid ? order : known)),
      knownOrders: this.state.knownOrders.map((known) => (known.oid === order.oid ? order : known)),
    };
  }

  abandonBreakoutReplacement(oid: number): void {
    const order = this.findOrder(oid);
    if (order?.breakout !== undefined)
      this.updateTrackedOrder({
        ...order,
        breakout: { ...order.breakout, replacementAbandoned: true },
      });
  }

  breakoutEntriesToCancel(replaceable: ReadonlySet<number>): number[] {
    return this.state.orders.flatMap((order) => {
      const { breakout } = order;
      if (breakout === undefined || order.awaitingFill !== undefined) return [];
      if (breakout.replacementAbandoned) return [order.oid];
      const oppositeFilled = this.state.knownOrders.some(
        (peer) =>
          peer.breakout?.barOpenTime === breakout.barOpenTime &&
          peer.breakout.side !== breakout.side &&
          new BigNumber(peer.filledSize ?? "0").gt(0),
      );
      const remaining = reversalRemaining(order);
      const { position } = this.state;
      const entryConflicts =
        remaining.isZero() &&
        position !== null &&
        (position.entryId !== order.intentId || this.closeableSize(breakout.side).gt(0));
      const replaced = this.state.knownOrders.some(
        (peer) => peer.breakout?.replacesOid === order.oid,
      );
      const reversalChanged = remaining.gt(0) && !this.closeableSize(breakout.side).eq(remaining);
      const canReplace = this.state.position === null && replaceable.has(order.oid);
      return oppositeFilled || entryConflicts || replaced || (reversalChanged && !canReplace)
        ? [order.oid]
        : [];
    });
  }

  /** 这一方向的成交最多能平掉本部署多少仓位（同向或空仓为 0）。 */
  closeableSize(side: FillSide): BigNumber {
    const position = this.state.position;
    const direction = side === "buy" ? "long" : "short";
    if (position === null || position.direction === direction) return new BigNumber(0);
    return new BigNumber(position.size);
  }

  /** 这笔成交是否已经对过账。 */
  isReconciled(fill: { readonly time: number; readonly tid: number }): boolean {
    const cursor = this.state.fillCursor;
    if (cursor === undefined) return false;
    return fill.time < cursor.time || (fill.time === cursor.time && cursor.tids.includes(fill.tid));
  }

  /** 记下这笔成交已对过账（不管是不是本部署的单子）。 */
  markReconciled(fill: { readonly time: number; readonly tid: number }): void {
    const cursor = this.state.fillCursor;
    this.state = {
      ...this.state,
      fillCursor:
        cursor === undefined || fill.time > cursor.time
          ? { time: fill.time, tids: [fill.tid] }
          : { time: cursor.time, tids: [...cursor.tids, fill.tid] },
    };
  }

  /** 资金费对到了哪个整点（全部币一起推进，见 reconcile.ts）。 */
  advanceFundingCursor(time: number): void {
    this.state = { ...this.state, fundingCursor: time };
  }

  /**
   * 结一笔整点资金费（正 = 收到）。空仓时只推进游标：那笔资金费不是本部署的仓位产生的。账户上该币的仓位比本部署记录的大
   *（所有者手动加了仓）时按比例只认本部署那份；方向和本部署相反（所有者手动反手）时都不是本部署的（SIGLA-2048）。
   */
  settleFunding(funding: { readonly usdc: BigNumber; readonly szi: BigNumber }): void {
    const position = this.state.position;
    let amount = new BigNumber(0);
    const sameDirection = funding.szi.isPositive() === (position?.direction === "long");
    if (position !== null && !funding.szi.isZero() && sameDirection) {
      const share = BigNumber.min(1, new BigNumber(position.size).div(funding.szi.abs()));
      amount = funding.usdc.times(share);
    }
    this.state = {
      ...this.state,
      funding: new BigNumber(this.state.funding).plus(amount).toFixed(),
      position:
        position === null
          ? null
          : { ...position, funding: new BigNumber(position.funding).plus(amount).toFixed() },
    };
  }

  /** 回执还没对上的成交量（没有回执记录的单子为 0）。 */
  unmatchedRecordedSize(order: LiveOrder): BigNumber {
    if (order.recordedSize === undefined) return new BigNumber(0);
    return new BigNumber(order.recordedSize).minus(order.matchedSize ?? "0");
  }

  /**
   * 回执已记进仓位的成交：只把这部分的手续费从回执暂记数换成 HL 实收（SIGLA-2045）。开仓单的手续费同时记进仓位，
   * 平仓时算进这笔交易的净盈亏。
   */
  matchRecordedFill(
    order: LiveOrder,
    exchange: { readonly size: BigNumber; readonly fee: BigNumber; readonly builderFee: BigNumber },
  ): void {
    const recordedSize = new BigNumber(order.recordedSize ?? "0");
    const provisional = recordedSize.isZero()
      ? new BigNumber(0)
      : new BigNumber(order.recordedFee ?? "0").times(exchange.size).div(recordedSize);
    const delta = exchange.fee.minus(provisional);
    const position = this.state.position;
    const ownsPosition =
      order.role === "entry" && position !== null && position.entryId === order.intentId;
    const matched: LiveOrder = {
      ...order,
      matchedSize: new BigNumber(order.matchedSize ?? "0").plus(exchange.size).toFixed(),
    };
    this.state = {
      ...this.state,
      fees: new BigNumber(this.state.fees).plus(delta).toFixed(),
      builderFees: this.builderFees().plus(exchange.builderFee).toFixed(),
      knownOrders: this.state.knownOrders.map((known) =>
        known.oid === order.oid ? matched : known,
      ),
      position:
        ownsPosition && position !== null
          ? {
              ...position,
              entryHlFee: new BigNumber(position.entryHlFee)
                .plus(delta)
                .minus(exchange.builderFee)
                .toFixed(),
              entryBuilderFee: new BigNumber(position.entryBuilderFee)
                .plus(exchange.builderFee)
                .toFixed(),
            }
          : position,
    };
  }

  /** 交易所上挂着的单子（限价开仓、止盈止损、追踪止损）在两根之间成交：按 HL 成交明细记账（SIGLA-2045）。 */
  settleExchangeFill(
    order: LiveOrder,
    exchange: LiveExchangeFill,
  ): readonly { fill: Fill; trade: ClosedTrade | null }[] {
    const { intentId } = order;
    if (order.breakout === undefined && order.trigger === undefined) {
      const plan = this.state.takeProfitPlan;
      const tier = order.takeProfitTier;
      if (tier !== undefined && plan?.id === intentId && plan.entryTime === tier.entryTime)
        this.setTakeProfitPlan(bookTakeProfitTier(plan, tier.index, exchange.size));
      return [
        this.settle(exchange, {
          order,
          intentId,
          reason: null,
          reduceOnly: order.role !== "entry",
          trigger: EXCHANGE_TRIGGER[order.role],
        }),
      ];
    }
    // 一笔 HL 成交可能跨过零仓；两腿按量分实收费用，并共用 oid 的累计已成交量。
    const closing = BigNumber.min(
      exchange.size,
      reversalRemaining(order),
      this.closeableSize(exchange.side),
    );
    const attribution = { intentId, reason: null, trigger: "breakout" as const };
    if (closing.isZero()) return [this.settleBreakoutOpen(order, exchange, attribution)];
    const fee = exchange.fee.times(closing).div(exchange.size);
    const builderFee = exchange.builderFee.times(closing).div(exchange.size);
    const closed = this.settle(
      { ...exchange, size: closing, fee, builderFee },
      {
        ...attribution,
        order,
        reduceOnly: true,
      },
    );
    if (closing.eq(exchange.size)) return [closed];
    return [
      closed,
      this.settleBreakoutOpen(
        this.findOrder(order.oid) ?? order,
        {
          ...exchange,
          size: exchange.size.minus(closing),
          fee: exchange.fee.minus(fee),
          builderFee: exchange.builderFee.minus(builderFee),
        },
        attribution,
      ),
    ];
  }

  private settleBreakoutOpen(
    order: LiveOrder,
    exchange: LiveExchangeFill,
    attribution: { readonly intentId: string; readonly reason: null; readonly trigger: "breakout" },
  ) {
    const opened = this.settle(exchange, { ...attribution, order, reduceOnly: false });
    if (order.size === undefined || order.breakout === undefined) return opened;
    const { reversalSize, replacesOid } = order.breakout;
    if (reversalSize === undefined && replacesOid === undefined) return opened;
    const targetSize = new BigNumber(order.size).minus(reversalSize ?? "0");
    const { position } = this.state;
    if (position !== null && targetSize.gt(0) && targetSize.lt(position.size))
      this.state = {
        ...this.state,
        breakoutRepair: { entryId: attribution.intentId, targetSize: targetSize.toFixed() },
      };
    return opened;
  }

  /**
   * 不是本部署挂的单的一笔成交（SIGLA-2048）：本账户被强平（`liquidation`），或所有者手动下的单（`manual`，仓位偏差记进账本时
   * 回放）。`reduceOnly` 时平掉本部署的仓位（数量由调用方截到 `closeableSize` 以内）；否则并入同向仓位（开仓价按量加权、entry
   * id 不变），或从空仓开出新仓位（entry id 取 `kind`）。成交记录上的单子 id 与成交方式都是 `kind`。
   */
  settleForeignFill(
    exchange: LiveExchangeFill,
    kind: ForeignFillKind,
    reduceOnly: boolean,
  ): { fill: Fill; trade: ClosedTrade | null } {
    return this.settle(exchange, {
      order: null,
      intentId: kind,
      reduceOnly,
      reason: null,
      trigger: kind,
    });
  }

  /**
   * 对齐到交易所上的仓位（SIGLA-2048，仓位偏差回放完手动成交还对不上的残差）：不记盈亏与手续费。同向沿用原仓位（entry
   * id、已计的开仓费与资金费），只改数量与开仓价；空仓或反向时原仓位作废，连同它的离场声明与离场单记录（同平仓）。
   */
  alignPosition(
    actual: { readonly size: BigNumber; readonly entryPrice: string | null },
    time: number,
  ): void {
    const previous = this.state.position;
    const direction = actual.size.gt(0) ? "long" : "short";
    const size = actual.size.abs();
    let position: StoredPosition | null = null;
    if (!size.isZero()) {
      if (actual.entryPrice === null) throw new Error("an open position needs an entry price");
      const entryPrice = new BigNumber(actual.entryPrice);
      position =
        previous !== null && previous.direction === direction
          ? { ...previous, size: size.toFixed(), entryPrice: entryPrice.toFixed() }
          : snapshotPosition({
              entryId: "manual" satisfies ForeignFillKind,
              direction,
              size,
              entryTime: time,
              entryPrice,
              entryHlFee: new BigNumber(0),
              entryBuilderFee: new BigNumber(0),
              entryReason: null,
              funding: new BigNumber(0),
              lowest: entryPrice,
              highest: entryPrice,
            });
    }
    const closed = previous !== null && position?.direction !== previous.direction;
    this.state = {
      ...this.state,
      position,
      ...(closed ? { lastClosedPosition: { entryTime: previous.entryTime, exitTime: time } } : {}),
    };
    if (previous !== null && position?.entryId !== previous.entryId) this.retire(previous.entryId);
  }

  /**
   * 仓位清零时作废离场声明。HL 自动撤仓位级止盈止损（SIGLA-2040），定量止盈保留 oid 直到再次确认终态或撤销。
   */
  private retire(entryId: string): void {
    const {
      unclaimedTpsl: _dropped,
      breakoutRepair: _repair,
      trailingActivated: _activated,
      takeProfitPlan: _tiers,
      takeProfitRetryAfter: _retry,
      ...base
    } = this.state;
    this.state = {
      ...base,
      exits: base.exits.filter(
        (exit) => exit.fromEntry !== entryId || exit.pendingDirection !== undefined,
      ),
      protection: { tpsl: null, trailing: null },
      orders: base.orders.filter(
        (order) => order.role === "entry" || order.takeProfitTier !== undefined,
      ),
    };
  }

  private settle(
    exchange: LiveExchangeFill,
    as: {
      /** 本部署的单子；强平、所有者手动成交这类不是本部署挂的单为 null（不进单子记录）。 */
      readonly order: LiveOrder | null;
      /** 成交记录上的单子 id：本部署的单子取它的 intentId。 */
      readonly intentId: string;
      readonly reduceOnly: boolean;
      readonly reason: string | null;
      readonly trigger: FillTrigger;
      /** 这是一次加仓的回执（SIG-205）：成交记录标 `positionChange: "add"`。 */
      readonly adding?: boolean;
    },
  ): { fill: Fill; trade: ClosedTrade | null } {
    const { order, intentId, reduceOnly, reason, trigger } = as;
    const { side, size, price, fee, builderFee, time } = exchange;
    const hlFee = fee.minus(builderFee);
    const previous = this.state.position;
    const direction = side === "buy" ? "long" : "short";
    let position: StoredPosition | null;
    let realized = new BigNumber(0);
    let trade: ClosedTrade | null = null;
    if (reduceOnly) {
      if (previous === null || previous.direction === direction || size.gt(previous.size))
        throw new Error("live close does not match the recorded position");
      const held = restorePosition(previous);
      const part = {
        ...held,
        size,
        entryHlFee: new BigNumber(previous.entryHlFee).times(size).div(previous.size),
        entryBuilderFee: new BigNumber(previous.entryBuilderFee).times(size).div(previous.size),
        funding: new BigNumber(previous.funding).times(size).div(previous.size),
        ...scaledPriorExcursions(held, (value) => value.times(size).div(previous.size)),
      };
      trade = closedTrade(
        part,
        { price, time, orderId: intentId, trigger, reason },
        { hl: hlFee, builder: builderFee },
        new BigNumber(0),
      );
      realized = new BigNumber(trade.grossPnl);
      const remainder = new BigNumber(previous.size).minus(size);
      // 只平了一部分（减仓、或整仓平仓只成交一部分，SIG-205）：推送按减仓推，不推成平仓
      if (!remainder.isZero()) trade = { ...trade, partial: true };
      position = remainder.isZero()
        ? null
        : {
            ...previous,
            size: remainder.toFixed(),
            entryHlFee: new BigNumber(previous.entryHlFee).minus(part.entryHlFee).toFixed(),
            entryBuilderFee: new BigNumber(previous.entryBuilderFee)
              .minus(part.entryBuilderFee)
              .toFixed(),
            funding: new BigNumber(previous.funding).minus(part.funding).toFixed(),
            ...partialCloseFeesAfter(previous, fee, remainder),
            ...storedExcursions(
              scaledPriorExcursions(held, (value) => value.times(remainder).div(previous.size)),
            ),
          };
    } else if (previous !== null) {
      // 同一张开仓单分几笔成交，或所有者手动加仓（仓位偏差记进账本时回放）：加到同一个仓位上，开仓价按成交量加权，entry id 不变
      if (previous.direction !== direction || (order !== null && previous.entryId !== intentId))
        throw new Error("live entry requires a flat ledger");
      const total = new BigNumber(previous.size).plus(size);
      // MAE / MFE 分段（SIG-205）：加仓前那段（含这笔成交价）按加仓前的数量与均价记下，之后从成交价起重新记
      const held = restorePosition(previous);
      const segment = excursionSegmentAfterAdd(
        {
          ...held,
          lowest: BigNumber.min(held.lowest, price),
          highest: BigNumber.max(held.highest, price),
        },
        price,
      );
      position = {
        ...previous,
        ...storedExcursions(segment),
        size: total.toFixed(),
        entryPrice: new BigNumber(previous.entryPrice)
          .times(previous.size)
          .plus(price.times(size))
          .div(total)
          .toFixed(),
        entryHlFee: new BigNumber(previous.entryHlFee).plus(hlFee).toFixed(),
        entryBuilderFee: new BigNumber(previous.entryBuilderFee).plus(builderFee).toFixed(),
      };
    } else {
      position = snapshotPosition({
        entryId: intentId,
        direction,
        size,
        entryTime: time,
        entryPrice: price,
        entryHlFee: hlFee,
        entryBuilderFee: builderFee,
        entryReason: reason,
        funding: new BigNumber(0),
        lowest: price,
        highest: price,
      });
    }
    const flat = position === null;
    const exits =
      previous === null && position !== null
        ? this.state.exits.map((declaration) => {
            if (
              declaration.fromEntry !== position.entryId ||
              declaration.pendingDirection !== position.direction
            )
              return declaration;
            const { pendingDirection: _activated, ...exit } = declaration;
            return exit;
          })
        : this.state.exits;
    const filledSize = new BigNumber(order?.filledSize ?? "0").plus(size);
    const settledOrder = order === null ? null : withFilledSize(order, filledSize);
    // 限价单只成交了一部分：交易所上还挂着剩下的量
    const stillResting =
      order?.size !== undefined &&
      filledSize.lt(order.size) &&
      (!flat || order.breakout !== undefined);
    this.state = {
      ...this.state,
      position,
      exits,
      ...(flat && previous !== null
        ? { lastClosedPosition: { entryTime: previous.entryTime, exitTime: time } }
        : {}),
      knownOrders:
        settledOrder === null
          ? this.state.knownOrders
          : [
              ...this.state.knownOrders.filter((known) => known.oid !== settledOrder.oid),
              settledOrder,
            ],
      realizedPnl: new BigNumber(this.state.realizedPnl).plus(realized).toFixed(),
      fees: new BigNumber(this.state.fees).plus(fee).toFixed(),
      builderFees: this.builderFees().plus(builderFee).toFixed(),
      orders: this.state.orders.flatMap((resting) => {
        if (settledOrder !== null && resting.oid === settledOrder.oid)
          return stillResting ? [settledOrder] : [];
        return [resting];
      }),
    };
    if (flat && previous !== null) this.retire(previous.entryId);
    else if (this.state.breakoutRepair !== undefined && this.breakoutRepair() === null) {
      const { breakoutRepair: _done, ...rest } = this.state;
      this.state = rest;
    }
    return {
      fill: {
        time,
        orderId: intentId,
        action: reduceOnly ? "close" : "open",
        side,
        price: price.toFixed(),
        size: size.toFixed(),
        notional: price.times(size).toFixed(),
        hlFee: hlFee.toFixed(),
        builderFee: builderFee.toFixed(),
        trigger,
        reason,
        ...(as.adding === true
          ? { positionChange: "add" as const }
          : reduceOnly && !flat
            ? { positionChange: "reduce" as const }
            : {}),
      },
      trade,
    };
  }
}

/** 仓位分段极值（SIG-205）的落盘形态：十进制字符串，没有的字段不写。 */
function storedExcursions(
  fields: Partial<Pick<OpenPosition, "priorMae" | "priorMfe" | "lowest" | "highest">>,
): Partial<Pick<StoredPosition, "priorMae" | "priorMfe" | "lowest" | "highest">> {
  const text = (value: BigNumber | undefined) => value?.toFixed();
  const entries = {
    priorMae: text(fields.priorMae),
    priorMfe: text(fields.priorMfe),
    lowest: text(fields.lowest),
    highest: text(fields.highest),
  };
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
}

/**
 * 部分平仓后留在本仓逐仓保证金里扣的平仓费（SIG-205，同回测账本 `OpenPosition.partialCloseFees`）：HL 先从逐仓保证金扣平仓费、
 * 再按剩余比例释放。回执不带手续费时按 0 记；只影响加仓购买力的估计。为 0 不写。
 */
function partialCloseFeesAfter(
  previous: StoredPosition,
  fee: BigNumber,
  remainder: BigNumber,
): Pick<StoredPosition, "partialCloseFees"> {
  const fees = partialCloseFeesAfterReduce(
    previous.partialCloseFees === undefined ? undefined : new BigNumber(previous.partialCloseFees),
    fee,
    remainder,
    new BigNumber(previous.size),
  );
  return fees.isZero() ? {} : { partialCloseFees: fees.toFixed() };
}

/** 下单回执的成交方式。 */
const TRIGGER_OF: Record<"ioc" | "gtc", FillTrigger> = { ioc: "market", gtc: "limit" };

/** 交易所上成交的单子按角色记成交触发方式（离场单归到止损 / 止盈 / 追踪止损）。 */
const EXCHANGE_TRIGGER: Record<LiveOrder["role"], FillTrigger> = {
  entry: "limit",
  close: "limit",
  tp: "take_profit",
  sl: "stop",
  trailing: "trailing_stop",
};

function positive(value: string): BigNumber {
  const amount = new BigNumber(value);
  if (!amount.isFinite() || amount.lte(0)) throw new Error("invalid live fill amount");
  return amount;
}

function reversalRemaining(order: LiveOrder): BigNumber {
  return BigNumber.max(
    0,
    new BigNumber(order.breakout?.reversalSize ?? "0").minus(order.filledSize ?? "0"),
  );
}

function withFilledSize(order: LiveOrder, filledSize: BigNumber): LiveOrder {
  if (order.size === undefined) return order;
  const { awaitingFill, ...base } = order;
  return {
    ...base,
    filledSize: filledSize.toFixed(),
    ...(awaitingFill !== undefined && filledSize.lt(awaitingFill) ? { awaitingFill } : {}),
  };
}
