import BigNumber from "bignumber.js";

import type { MarginTier } from "@sigla/perps/server";
import { floorHlSizeToLot } from "@sigla/shared-kernel/server";

import { addSize, reduceSize } from "../calculators/positionScaling";
import { riskEntrySize } from "../calculators/riskEntrySize";
import {
  bookTakeProfitTier,
  executableTakeProfitTiers,
  planTakeProfitTiers,
  tieredExitOf,
  type TakeProfitPlan,
} from "../calculators/takeProfitTiers";
import type {
  AddIntent,
  Direction,
  EntryIntent,
  ExitIntent,
  MarketIntent,
  OrderIntent,
} from "../signal/dsl";
import type { MarketSpec } from "../value-objects/marketData";
import { toLedger } from "./bridge";
import {
  advanceTrail,
  armExit,
  entrySide,
  exitBand,
  exitSide,
  findExitHit,
  pickFirstExitHit,
  restoreArmedExit,
  snapshotArmedExit,
  type ArmedExit,
  type ExitBand,
} from "./exitOrders";
import {
  fillFees,
  marketFillPrice,
  roundPriceAgainstUser,
  type FillFees,
  type FillSide,
} from "./fills";
import type { LedgerBar } from "./ledgerBar";
import {
  restorePosition,
  snapshotPosition,
  type ClosedPositionTimes,
  type LedgerSnapshot,
  type RestingEntry,
  type RestingExit,
} from "./ledgerSnapshot";
import {
  freeMarginOutside,
  fundingPayment,
  isolatedEntrySkipReason,
  isolatedPositionMargin,
  ledgerMarginTiers,
  liquidationPrice,
  liquidationReference,
  partialCloseFeesAfterReduce,
} from "./margin";
import {
  closedTrade,
  excursionSegmentAfterAdd,
  positionPnl,
  scaledPriorExcursions,
  type ClosedTrade,
  type Fill,
  type FillTrigger,
  type OpenPosition,
  type SkippedOrder,
} from "./records";

// 模拟账户（账本层，BigNumber 全程）：单一净仓位（Pine 默认 pyramiding = 0）。同向 entry 忽略；反向 entry 先平后开；
// close 只平由同 id entry 开出的仓位。现金含锁在逐仓内的保证金；权益 = 现金 + 未实现盈亏。
// 加仓 / 减仓（SIG-205，规则见 `calculators/positionScaling.ts` 与 margin.ts）：`add` 并进同一个仓位（均价按量加权，entry id 与
// 开仓时刻不变），`close` 带 `qtyPercent` 只平一部分（单独记一笔交易，手续费与资金费按比例分）；挂着的离场单照旧管整个仓位。
// 挂单（SIGLA-1873）：限价入场单与离场单在收盘时挂上、从下一根起按 K 线高低价判断（规则见 exitOrders.ts）。
// - 限价单要价格**穿过**限价才成交（只碰到不算），按限价成交、不加滑点；费率同市价单（保守地按 taker 计）。
//   同一根最多成交一张限价入场单（不知道本根先高还是先低，不记盘中往返）。
// - 离场单按 id 一直挂着，直到被同 id 替换或 `strategy.cancel`；它跟的仓位平掉后暂停，同一 entry id 再开仓时按原价位
//   重新生效（与同时挂的限价入场单配对：限价单晚些成交也带着它的括号单）。
//   换版本只保留当前仓位的挂载、不保留旧意图，因此旧离场单在这笔仓位平掉后作废（SIGLA-2038）。
// 资金费与强平（SIGLA-1874，规则见 margin.ts）：资金费随仓位记账（正 = 收到），计入现金与这笔交易的净盈亏；强平和止损类
// 离场单一样按最高 / 最低价判断，谁的价位先被触到谁先成交，同价或跳空时算强平（保守），也先于止盈。
// 一根 K 线里开盘之后的整点（4h / 1d）不知道盘中几点平仓：付出的在开盘时提前扣，收到的等撑过盘中撮合、还是同一个仓位才
// 入账——两头都偏保守，不让还没到点的收入推远强平价。

/** 强平成交的单号（不是脚本发出的单子）。 */
const LIQUIDATION_ORDER_ID = "liquidation";

/** 停止模拟部署时平仓那笔的单号与原因（不是脚本发出的单子，SIGLA-1877）。 */
const STOP_ORDER_ID = "deployment_stop";
const STOP_REASON = "deployment stopped";

/** 平仓那笔：单号、原因、成交方式。 */
interface CloseOrder {
  readonly orderId: string;
  readonly reason: string | null;
  readonly trigger: FillTrigger;
}

/** 挂起待入账的盘中资金费收入（只给开盘时的那个仓位）。 */
interface DeferredFunding {
  readonly entryId: string;
  readonly entryTime: number;
  readonly rates: readonly BigNumber[];
  readonly price: BigNumber;
}

export interface LedgerCosts {
  /** 滑点比例（bps / 10000）。 */
  readonly slippage: BigNumber;
  readonly hlFeeRate: BigNumber;
  readonly leverage: BigNumber;
}

export class SimulatedAccount {
  readonly fills: Fill[] = [];
  readonly trades: ClosedTrade[] = [];
  readonly skipped: SkippedOrder[] = [];
  private cash: BigNumber;
  private openPosition: OpenPosition | null = null;
  private lastClosedPosition: ClosedPositionTimes | undefined;
  private fees: FillFees = { hl: new BigNumber(0), builder: new BigNumber(0) };
  private funding = new BigNumber(0);
  private deferredFunding: DeferredFunding | null = null;
  /** 挂着的限价与突破入场单（按 id，后挂的替换先挂的）。 */
  private readonly limitEntries = new Map<string, RestingEntry>();
  /** 挂着的离场单（按 id）；仓位开出来之前、以及仓位平掉之后只记意图。 */
  private readonly exits = new Map<string, RestingExit>();
  /** 已挂到当前仓位上的离场单。 */
  private armed = new Map<string, ArmedExit>();
  private takeProfitPlan: TakeProfitPlan | undefined;
  private readonly market: MarketSpec;
  private readonly costs: LedgerCosts;
  private readonly marginTiers: readonly MarginTier[];

  constructor(initialCapital: BigNumber, market: MarketSpec, costs: LedgerCosts) {
    this.cash = initialCapital;
    this.market = market;
    this.costs = costs;
    this.marginTiers = ledgerMarginTiers(market.marginTiers);
  }

  /** 从快照还原（模拟部署推进下一根之前）。 */
  static restore(
    snapshot: LedgerSnapshot,
    market: MarketSpec,
    costs: LedgerCosts,
  ): SimulatedAccount {
    const account = new SimulatedAccount(new BigNumber(snapshot.cash), market, costs);
    account.openPosition = snapshot.position === null ? null : restorePosition(snapshot.position);
    account.lastClosedPosition = snapshot.lastClosedPosition;
    account.takeProfitPlan = snapshot.takeProfitPlan;
    account.fees = {
      hl: new BigNumber(snapshot.fees.hl),
      builder: new BigNumber(snapshot.fees.builder),
    };
    account.funding = new BigNumber(snapshot.funding);
    for (const intent of snapshot.limitEntries) account.limitEntries.set(intent.id, intent);
    for (const intent of snapshot.exits) account.exits.set(intent.id, intent);
    account.armed = new Map(
      snapshot.armed.map((exit) => [exit.intent.id, restoreArmedExit(exit)] as const),
    );
    return account;
  }

  /** 两根 K 线之间的状态（盘中挂起的资金费收入那时总已结清）。 */
  snapshot(): LedgerSnapshot {
    if (this.deferredFunding !== null) throw new Error("ledger snapshots are taken between bars");
    return {
      cash: this.cash.toFixed(),
      position: this.openPosition === null ? null : snapshotPosition(this.openPosition),
      ...(this.lastClosedPosition === undefined
        ? {}
        : { lastClosedPosition: this.lastClosedPosition }),
      fees: { hl: this.fees.hl.toFixed(), builder: this.fees.builder.toFixed() },
      funding: this.funding.toFixed(),
      limitEntries: [...this.limitEntries.values()],
      exits: [...this.exits.values()],
      armed: [...this.armed.values()].map(snapshotArmedExit),
      ...(this.takeProfitPlan === undefined ? {} : { takeProfitPlan: this.takeProfitPlan }),
    };
  }

  get position(): OpenPosition | null {
    return this.openPosition;
  }

  /** 挂在当前仓位上的离场单（脚本给的价位，未取整；`strategy.adjust_exits` 用，SIG-199）。 */
  get armedExits(): readonly ExitIntent[] {
    return [...this.armed.values()].map((exit) => exit.intent);
  }

  get positionTimes() {
    return {
      lastOpenTime: this.openPosition?.entryTime ?? this.lastClosedPosition?.entryTime ?? null,
      lastCloseTime: this.lastClosedPosition?.exitTime ?? null,
    };
  }

  /** 全部成交（含期末未平仓位的开仓那笔）累计的手续费。 */
  get totalFees(): FillFees {
    return this.fees;
  }

  /** 累计资金费净收付（含期末未平仓位已结的部分；正 = 收到）。 */
  get totalFunding(): BigNumber {
    return this.funding;
  }

  /**
   * 一根 K 线开盘后（开盘市价单成交之后）的资金费，按开盘后的仓位与开盘价（oracle 价的代替）：`atOpen` = 开盘那个整点的
   * 费率，照常收付；`intrabar` = 本根时段内其余整点的费率，付出的现在就扣，收到的挂起，`settleDeferredFunding` 时
   * 仓位还是同一个才入账。没有仓位不收付。
   */
  settleBarFunding(
    atOpen: BigNumber | undefined,
    intrabar: readonly BigNumber[],
    price: BigNumber,
  ): void {
    this.deferredFunding = null;
    const position = this.openPosition;
    if (position === null) return;
    if (atOpen !== undefined) this.settleFunding(atOpen, price);
    const receipts: BigNumber[] = [];
    for (const rate of intrabar) {
      if (this.fundingFor(position, rate, price).lt(0)) this.settleFunding(rate, price);
      else receipts.push(rate);
    }
    if (receipts.length > 0) {
      const { entryId, entryTime } = position;
      this.deferredFunding = { entryId, entryTime, rates: receipts, price };
    }
  }

  /** 盘中撮合之后：挂起的盘中资金费收入，仓位还是开盘时那一个才入账（盘中被平掉 / 强平 / 反手的不入账）。 */
  settleDeferredFunding(): void {
    const deferred = this.deferredFunding;
    this.deferredFunding = null;
    const position = this.openPosition;
    if (
      deferred === null ||
      position?.entryId !== deferred.entryId ||
      position.entryTime !== deferred.entryTime
    ) {
      return;
    }
    for (const rate of deferred.rates) this.settleFunding(rate, deferred.price);
  }

  equity(mark: BigNumber): BigNumber {
    const position = this.openPosition;
    return position === null ? this.cash : this.cash.plus(positionPnl(position, mark));
  }

  /** 开盘已越过强平线：旧仓先强平，之后市价意图按剩余现金执行（整根与 1m 共用）。 */
  liquidateAtOpen(open: BigNumber, time: number): boolean {
    const position = this.openPosition;
    if (position === null) return false;
    const level = this.liquidationLevel(position);
    if (level === null || (position.direction === "long" ? open.gt(level) : open.lt(level))) {
      return false;
    }
    this.observe(open);
    this.liquidate(open, time);
    return true;
  }

  /** 收盘求值发出的市价单（市价 entry / close）在下一根开盘成交（`open` = 开盘价，另加滑点）。 */
  executeMarket(intent: MarketIntent, open: BigNumber, time: number): void {
    const slipped = (side: FillSide) =>
      marketFillPrice(open, this.costs.slippage, side, this.market.szDecimals);
    const current = this.openPosition;
    if (intent.kind === "close") {
      if (current?.entryId !== intent.id) return;
      const size = reduceSize(current.size, intent.qtyPercent, this.market.szDecimals);
      if (size.isZero()) {
        this.skipped.push({ time, orderId: intent.id, reason: "size_below_lot" });
        return;
      }
      this.observe(open);
      const price = slipped(exitSide(current.direction));
      if (size.eq(current.size)) this.closeAt(price, time, intent.id, intent.reason, "market");
      else this.reduceAt(price, size, time, intent.id, intent.reason);
      return;
    }
    if (intent.kind === "add") {
      if (current?.entryId === intent.id && current.direction === intent.direction) {
        // 开盘时仓位已在：先把开盘价记进加仓前这一段的极值
        this.observe(open);
        this.addAt(intent, this.openPosition ?? current, open, time);
      }
      return;
    }
    if (current !== null && current.direction === intent.direction) return;
    const price = slipped(entrySide(intent.direction));
    if (current !== null) {
      this.observe(open);
      this.closeAt(slipped(exitSide(current.direction)), time, intent.id, intent.reason, "market");
    }
    this.openAt(intent, price, time, "market");
  }

  /** 停止模拟部署（SIGLA-1877）：仓位按给定市价加滑点平掉、计手续费；挂着的限价入场单与离场单全部撤掉。 */
  closeOut(price: BigNumber, time: number): void {
    const position = this.openPosition;
    if (position !== null) {
      this.observe(price);
      const fill = marketFillPrice(
        price,
        this.costs.slippage,
        exitSide(position.direction),
        this.market.szDecimals,
      );
      this.closeAt(fill, time, STOP_ORDER_ID, STOP_REASON, "market");
    }
    this.limitEntries.clear();
    this.exits.clear();
    this.armed = new Map();
  }

  /**
   * 收盘时挂单：限价入场单（替换同 id 的旧单）、离场单（仓位已开就立刻挂到仓位上，追踪从本根收盘价起算）、撤单。
   * 市价 entry 会撤掉同 id 的限价单（同 id 的新单替换旧单），由调用方另行排到下一根开盘。`close` = 本根收盘价。
   */
  place(intent: OrderIntent, close: BigNumber, time = 0, reverseInto?: Direction): void {
    switch (intent.kind) {
      case "entry":
        this.limitEntries.delete(intent.id);
        if (intent.stop != null) this.limitEntries.set(intent.id, { ...intent, breakoutBar: time });
        else if (intent.limit !== null) this.limitEntries.set(intent.id, intent);
        return;
      case "exit": {
        if (intent.takeProfitTiers !== undefined && reverseInto !== undefined) {
          this.exits.set(intent.id, { ...intent, pendingDirection: reverseInto });
          return;
        }
        const position = this.openPosition;
        // 调整旧仓的挂载时保留已登记、尚未成交的反手声明。
        if (
          intent.adjusted !== true ||
          position?.entryId !== intent.fromEntry ||
          this.exits.get(intent.id)?.pendingDirection === undefined
        )
          this.exits.set(intent.id, intent);
        if (position?.entryId !== intent.fromEntry) {
          // 同 id 改挂到别的 entry：当前仓位上的旧挂载立即失效。
          this.armed.delete(intent.id);
          return;
        }
        this.armed.set(
          intent.id,
          armExit({
            intent,
            direction: position.direction,
            startPrice: close,
            szDecimals: this.market.szDecimals,
            previous: this.armed.get(intent.id),
          }),
        );
        return;
      }
      case "cancel":
        this.limitEntries.delete(intent.id);
        this.exits.delete(intent.id);
        this.armed.delete(intent.id);
        return;
      case "close":
      case "add":
        return;
    }
  }

  /**
   * K 线内的撮合（开盘市价单与整点资金费之后、收盘求值之前）：先看当前仓位的强平与离场单，再看入场挂单（最多成交一张）。
   * 本根由挂单开出的仓位，其强平与离场单从下一根起才判断（不知道本根先高还是先低）。
   */
  processBar(bar: LedgerBar, stopOnLiquidation = false, exitsAlreadySettled = false): void {
    const position = this.openPosition;
    if (position !== null) {
      const exited = !exitsAlreadySettled && this.settleExitHit(position, bar);
      if (exited && stopOnLiquidation && this.trades.at(-1)?.exitTrigger === "liquidation") return;
      if (this.isCurrent(position)) {
        this.armed = new Map([...this.armed].map(([id, exit]) => [id, advanceTrail(exit, bar)]));
      }
    }
    for (const intent of [...this.limitEntries.values()]) {
      if (this.tryRestingEntry(intent, bar)) break;
    }
    // 整根都持有（本根没被平掉、没被反手）：这根的最高 / 最低价都确定发生在持仓期间。
    if (!exitsAlreadySettled && position !== null && this.isCurrent(position))
      this.observe(bar.high, bar.low);
  }

  /**
   * 盘中的一分钟（模拟部署的盘中检查，SIGLA-1878）：强平与离场单按同一套规则、用这一分钟的高低价判断，触发了就平掉（成交
   * 时刻 = 这一分钟）并返回 true。没触发 = 这一分钟整段都持有，最高 / 最低价记进 MAE / MFE。追踪止损不在盘中推进（规则是
   * 本根用开盘前的极值判断、本根的高低价下一根才生效），限价入场单仍在收盘时按整根撮合。
   */
  exitWithin(minute: LedgerBar): boolean {
    const position = this.openPosition;
    if (position === null) return false;
    if (this.settleExitHit(position, minute)) return true;
    this.observe(minute.high, minute.low);
    return false;
  }

  /**
   * 当前仓位的触发区间（盘中检查按它比对 1m，SIGLA-1878）：多头跌到止损类价位与强平价里最高的、涨到止盈里最低的就会触发，
   * 空头相反。没有仓位，或仓位上没有任何价位 → null。
   */
  exitBand(): ExitBand | null {
    const position = this.openPosition;
    if (position === null) return null;
    const plan = this.syncTakeProfitPlan(position);
    const current = [...this.armed.values()];
    const level = this.liquidationLevel(position);
    if (plan === undefined) return exitBand(position.direction, current, level);
    const band = exitBand(
      position.direction,
      current.map((exit) => ({ ...exit, takeProfit: null })),
      level,
    );
    const [next] = executableTakeProfitTiers(plan);
    if (next === undefined) return band;
    const target = new BigNumber(next.price);
    return position.direction === "long"
      ? { below: band?.below ?? null, above: target }
      : { below: target, above: band?.above ?? null };
  }

  /**
   * 当前仓位在这一段（一根 K 线或盘中一分钟）里的强平与离场单：触发了就按参考价平掉 / 强平并返回 true；没触发返回 false。
   * 止损类离场单的价位严格先于强平价被触到才先成交；同价、跳空或只有止盈 → 强平（保守）。
   */
  private settleExitHit(position: OpenPosition, bar: LedgerBar): boolean {
    const plan = this.syncTakeProfitPlan(position);
    const hits = [...this.armed.values()].flatMap((exit) => {
      const hit = findExitHit(plan === undefined ? exit : { ...exit, takeProfit: null }, bar);
      return hit === null ? [] : [hit];
    });
    const hit = pickFirstExitHit(hits);
    const level = this.liquidationLevel(position);
    const liquidationAt =
      level === null ? null : liquidationReference(position.direction, level, bar);
    const stopFirst =
      hit !== null &&
      hit.trigger !== "take_profit" &&
      (liquidationAt === null ||
        (position.direction === "long"
          ? hit.reference.gt(liquidationAt)
          : hit.reference.lt(liquidationAt)));
    if (liquidationAt !== null && !stopFirst) {
      this.observe(bar.open, liquidationAt);
      this.liquidate(liquidationAt, bar.time);
      return true;
    }
    if (hit === null)
      return plan === undefined ? false : this.settleTakeProfitTiers(plan, position, bar);
    this.observe(bar.open, hit.reference);
    const price = marketFillPrice(
      hit.reference,
      this.costs.slippage,
      exitSide(position.direction),
      this.market.szDecimals,
    );
    this.closeAt(price, bar.time, hit.exit.intent.id, hit.exit.intent.reason, hit.trigger);
    return true;
  }

  private syncTakeProfitPlan(position: OpenPosition): TakeProfitPlan | undefined {
    this.takeProfitPlan = planTakeProfitTiers(
      { ...position, size: position.size.toFixed() },
      tieredExitOf(
        [...this.armed.values()].map((exit) => exit.intent),
        position.entryId,
      ),
      this.takeProfitPlan,
      this.market.szDecimals,
    );
    return this.takeProfitPlan;
  }

  private settleTakeProfitTiers(
    plan: TakeProfitPlan,
    position: OpenPosition,
    bar: LedgerBar,
  ): boolean {
    let filled = false;
    const side = exitSide(position.direction);
    const reason = this.armed.get(plan.id)?.intent.reason ?? null;
    for (const tier of executableTakeProfitTiers(plan)) {
      const current = this.openPosition;
      if (current === null) break;
      const reference = new BigNumber(tier.price);
      if (position.direction === "long" ? bar.high.lt(reference) : bar.low.gt(reference)) break;
      this.observe(bar.open, reference);
      const price = marketFillPrice(reference, this.costs.slippage, side, this.market.szDecimals);
      const size = BigNumber.min(current.size, tier.size);
      if (size.eq(current.size)) this.closeAt(price, bar.time, plan.id, reason, "take_profit");
      else {
        this.reduceAt(price, size, bar.time, plan.id, reason, "take_profit");
        this.takeProfitPlan = bookTakeProfitTier(this.takeProfitPlan!, tier.index, size);
      }
      filled = true;
    }
    return filled;
  }

  /**
   * 记下持仓期间确定出现过的市场价（MAE / MFE 的口径，spec §4）：整根持有的 K 线记最高 / 最低价；开仓那根只记成交价（盘中
   * 限价成交另记收盘价），平仓那根只记开盘价与触发价（止损 / 止盈 / 强平价、限价；市价单就是开盘价）——不知道盘中先高
   * 还是先低，不猜；也不记含滑点的成交价（滑点是成本，不是行情）。
   */
  private observe(...prices: BigNumber[]): void {
    const position = this.openPosition;
    if (position === null) return;
    this.openPosition = {
      ...position,
      lowest: BigNumber.min(position.lowest, ...prices),
      highest: BigNumber.max(position.highest, ...prices),
    };
  }

  /** 这个仓位还是当前仓位（资金费 / 价格记录会换对象，按开仓单号与时刻认）。 */
  private isCurrent(position: OpenPosition): boolean {
    const current = this.openPosition;
    return current?.entryId === position.entryId && current.entryTime === position.entryTime;
  }

  /** 撮合入场挂单；已触发但没成交的 stop-limit 落盘为普通限价单。 */
  private tryRestingEntry(intent: RestingEntry, bar: LedgerBar): boolean {
    const side = entrySide(intent.direction);
    const buy = side === "buy";
    const priceRule = {
      kind: "price",
      szDecimals: this.market.szDecimals,
      side,
    } as const;
    const stop = intent.stop == null ? null : toLedger(intent.stop, priceRule);
    if (stop !== null && (buy ? bar.high.lt(stop) : bar.low.gt(stop))) return false;
    const intrabar = stop !== null && (buy ? bar.open.lt(stop) : bar.open.gt(stop));
    const limit = intent.limit === null ? null : toLedger(intent.limit, priceRule);
    if (stop !== null && limit !== null)
      this.limitEntries.set(intent.id, { ...intent, stop: null });
    const current = this.openPosition;
    if (limit !== null) {
      // 盘中触发前可能已经走完另一侧极值，只能用触发价判断当时能否成交。
      const reachable = intrabar ? stop : buy ? bar.low : bar.high;
      if (!(buy ? reachable.lt(limit) : reachable.gt(limit))) return false;
    }
    if (stop === null && limit === null) return false;
    if (current?.direction === intent.direction) {
      if (limit === null) this.limitEntries.delete(intent.id);
      return false;
    }

    const reference = limit ?? (intrabar ? stop : bar.open);
    const trigger = stop !== null || intent.breakoutBar !== undefined ? "breakout" : "limit";
    const price =
      limit ?? marketFillPrice(reference, this.costs.slippage, side, this.market.szDecimals);
    this.limitEntries.delete(intent.id);
    if (current !== null) {
      this.observe(bar.open, reference);
      this.closeAt(price, bar.time, intent.id, intent.reason, trigger);
    }
    this.openAt(intent, price, bar.time, trigger);
    if (intent.breakoutBar !== undefined && this.openPosition?.direction === intent.direction) {
      for (const peer of this.limitEntries.values()) {
        if (peer.breakoutBar === intent.breakoutBar && peer.direction !== intent.direction)
          this.limitEntries.delete(peer.id);
      }
    }
    // 盘中成交：之后确定发生的只有收盘价（本根的强平与离场单从下一根起判断）。
    this.observe(bar.close);
    return true;
  }

  private openAt(intent: EntryIntent, price: BigNumber, time: number, trigger: FillTrigger): void {
    const side = entrySide(intent.direction);
    const equity = this.cash;
    if (equity.lte(0)) {
      this.skipped.push({ time, orderId: intent.id, reason: "no_equity" });
      return;
    }
    const size = this.entrySize(intent, price, equity);
    if (size === null) {
      this.skipped.push({ time, orderId: intent.id, reason: "invalid_risk_stop" });
      return;
    }
    if (size.lte(0)) {
      this.skipped.push({ time, orderId: intent.id, reason: "size_below_lot" });
      return;
    }
    const notional = price.times(size);
    const marginSkip = isolatedEntrySkipReason(notional, this.costs.leverage, this.cash);
    if (marginSkip !== null) {
      this.skipped.push({ time, orderId: intent.id, reason: marginSkip });
      return;
    }
    const fees = fillFees(notional, this.costs.hlFeeRate);
    this.cash = this.cash.minus(fees.hl).minus(fees.builder);
    this.openPosition = {
      entryId: intent.id,
      direction: intent.direction,
      size,
      entryTime: time,
      entryPrice: price,
      entryHlFee: fees.hl,
      entryBuilderFee: fees.builder,
      entryReason: intent.reason,
      funding: new BigNumber(0),
      lowest: price,
      highest: price,
    };
    this.recordFill(time, intent.id, "open", side, price, size, fees, trigger, intent.reason);
    for (const declaration of this.exits.values()) {
      const { pendingDirection, ...exit } = declaration;
      if (
        exit.fromEntry !== intent.id ||
        (pendingDirection !== undefined && pendingDirection !== intent.direction)
      )
        continue;
      if (pendingDirection !== undefined) this.exits.set(exit.id, exit);
      this.armed.set(
        exit.id,
        armExit({
          intent: exit,
          direction: intent.direction,
          startPrice: price,
          szDecimals: this.market.szDecimals,
          previous: undefined,
        }),
      );
    }
  }

  /**
   * 加仓（SIG-205）：按成交价并进当前仓位。权益含本仓未实现盈亏；购买力与保证金只看本仓之外的现金（逐仓的浮盈不能开新仓）。
   * 新增那笔的初始保证金 = 名义 ÷ 杠杆，手续费在本仓保证金内扣（同开仓）；均价按量加权，强平价随之按新的数量、均价与逐仓保证金
   * 重算（`liquidationLevel`）。
   */
  private addAt(intent: AddIntent, position: OpenPosition, open: BigNumber, time: number): void {
    const { leverage } = this.costs;
    const price = marketFillPrice(
      open,
      this.costs.slippage,
      entrySide(position.direction),
      this.market.szDecimals,
    );
    const equity = this.cash.plus(positionPnl(position, price));
    const freeMargin = freeMarginOutside(this.cash, position, leverage);
    if (equity.lte(0)) {
      this.skipped.push({ time, orderId: intent.id, reason: "no_equity" });
      return;
    }
    if (freeMargin.lte(0)) {
      this.skipped.push({ time, orderId: intent.id, reason: "insufficient_margin" });
      return;
    }
    const { szDecimals } = this.market;
    const size = addSize({ intent, price, equity, freeMargin, leverage, szDecimals });
    if (size === null) {
      this.skipped.push({ time, orderId: intent.id, reason: "invalid_risk_stop" });
      return;
    }
    if (size.lte(0)) {
      this.skipped.push({ time, orderId: intent.id, reason: "size_below_lot" });
      return;
    }
    const notional = price.times(size);
    const marginSkip = isolatedEntrySkipReason(notional, leverage, freeMargin);
    if (marginSkip !== null) {
      this.skipped.push({ time, orderId: intent.id, reason: marginSkip });
      return;
    }
    const fees = fillFees(notional, this.costs.hlFeeRate);
    this.cash = this.cash.minus(fees.hl).minus(fees.builder);
    const total = position.size.plus(size);
    this.openPosition = {
      ...position,
      size: total,
      entryPrice: position.entryPrice.times(position.size).plus(notional).div(total),
      entryHlFee: position.entryHlFee.plus(fees.hl),
      entryBuilderFee: position.entryBuilderFee.plus(fees.builder),
      // MAE / MFE 分段：加仓前的极值按加仓前的数量与均价记下，之后从开盘价（不含滑点）起重新记
      ...excursionSegmentAfterAdd(position, open),
      adds: (position.adds ?? 0) + 1,
    };
    const side = entrySide(position.direction);
    this.recordFill(
      time,
      intent.id,
      "open",
      side,
      price,
      size,
      fees,
      "market",
      intent.reason,
      "add",
    );
  }

  /**
   * 减仓（SIG-205）：按给定成交价平掉 `size`（小于整仓），平掉的那份单独记一笔交易：开仓手续费与资金费按比例分给它，平仓费整笔
   * 记在它上面。剩下的仓位开仓价与时刻不变；逐仓保证金按 HL 口径 =（1 − 减仓比例）×（减仓前保证金 − 平仓费）。离场单不动。
   */
  private reduceAt(
    price: BigNumber,
    size: BigNumber,
    time: number,
    orderId: string,
    reason: string | null,
    trigger: "market" | "take_profit" = "market",
  ): void {
    const position = this.openPosition;
    if (position === null) return;
    const share = (value: BigNumber) => value.times(size).div(position.size);
    const part: OpenPosition = {
      ...position,
      size,
      entryHlFee: share(position.entryHlFee),
      entryBuilderFee: share(position.entryBuilderFee),
      funding: share(position.funding),
      ...scaledPriorExcursions(position, share),
    };
    const fees = fillFees(price.times(size), this.costs.hlFeeRate);
    const closeFees = fees.hl.plus(fees.builder);
    const grossPnl = positionPnl(part, price);
    this.cash = this.cash.plus(grossPnl).minus(closeFees);
    const remaining = position.size.minus(size);
    this.openPosition = {
      ...position,
      size: remaining,
      entryHlFee: position.entryHlFee.minus(part.entryHlFee),
      entryBuilderFee: position.entryBuilderFee.minus(part.entryBuilderFee),
      funding: position.funding.minus(part.funding),
      ...scaledPriorExcursions(position, (value) => value.times(remaining).div(position.size)),
      partialCloseFees: partialCloseFeesAfterReduce(
        position.partialCloseFees,
        closeFees,
        remaining,
        position.size,
      ),
    };
    const side = exitSide(position.direction);
    this.recordFill(time, orderId, "close", side, price, size, fees, trigger, reason, "reduce");
    this.trades.push({
      ...closedTrade(part, { price, time, orderId, trigger, reason }, fees, new BigNumber(0)),
      partial: true,
    });
  }

  private entrySize(intent: EntryIntent, price: BigNumber, equity: BigNumber): BigNumber | null {
    const { szDecimals } = this.market;
    if (intent.qtyType === "risk")
      return riskEntrySize(intent, equity, this.costs.leverage, szDecimals);
    const qty = toLedger(intent.qty, { kind: "amount" });
    const requested =
      intent.qtyType === "fixed"
        ? qty
        : (intent.qtyType === "cash" ? qty : equity.times(qty).div(100)).div(price);
    const affordable = equity.times(this.costs.leverage).div(price);
    return floorHlSizeToLot(BigNumber.min(requested, affordable), szDecimals);
  }

  /** 按给定成交价平掉整个仓位；挂在这个仓位上的离场单暂停（意图仍挂着，同 entry id 再开仓时重新生效）。 */
  private closeAt(
    price: BigNumber,
    time: number,
    orderId: string,
    reason: string | null,
    trigger: FillTrigger,
  ): void {
    const position = this.openPosition;
    if (position === null) return;
    const fees = fillFees(price.times(position.size), this.costs.hlFeeRate);
    this.settleClose(position, price, time, { orderId, reason, trigger }, fees, new BigNumber(0));
  }

  /**
   * 强平（backstop 口径，保守）：仓位按参考价转走、不收手续费，本仓剩余保证金不退，其余现金保留。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations（"During backstop liquidation, the maintenance
   * margin is not returned to the user."）
   */
  private liquidate(reference: BigNumber, time: number): void {
    const position = this.openPosition;
    if (position === null) return;
    // 成交价同其他成交一样按 HL 价格规则取整、方向对用户不利（触发判断用的是没取整的强平价）。
    const price = roundPriceAgainstUser(
      reference,
      this.market.szDecimals,
      exitSide(position.direction),
    );
    const forfeited = isolatedPositionMargin(position, this.costs.leverage).plus(
      positionPnl(position, price),
    );
    const noFees = { hl: new BigNumber(0), builder: new BigNumber(0) };
    const order = { orderId: LIQUIDATION_ORDER_ID, reason: null, trigger: "liquidation" } as const;
    this.settleClose(position, price, time, order, noFees, forfeited);
  }

  /** 当前仓位的强平价；不会被强平 → null。 */
  private liquidationLevel(position: OpenPosition): BigNumber | null {
    return liquidationPrice({
      direction: position.direction,
      size: position.size,
      entryPrice: position.entryPrice,
      isolatedMargin: isolatedPositionMargin(position, this.costs.leverage),
      tiers: this.marginTiers,
    });
  }

  private fundingFor(position: OpenPosition, rate: BigNumber, price: BigNumber): BigNumber {
    return fundingPayment({ direction: position.direction, size: position.size, price, rate });
  }

  /** 一次整点资金费：按当前仓位与结算价收付（`rate` = 本小时费率）。没有仓位不收付。 */
  settleFunding(rate: BigNumber, price: BigNumber): void {
    const position = this.openPosition;
    if (position === null) return;
    const payment = this.fundingFor(position, rate, price);
    this.cash = this.cash.plus(payment);
    this.funding = this.funding.plus(payment);
    this.openPosition = { ...position, funding: position.funding.plus(payment) };
  }

  private settleClose(
    position: OpenPosition,
    price: BigNumber,
    time: number,
    { orderId, reason, trigger }: CloseOrder,
    fees: FillFees,
    forfeited: BigNumber,
  ): void {
    const side = exitSide(position.direction);
    const grossPnl = positionPnl(position, price);
    this.cash = this.cash.plus(grossPnl).minus(fees.hl).minus(fees.builder).minus(forfeited);
    this.lastClosedPosition = { entryTime: position.entryTime, exitTime: time };
    const armed = this.armed;
    this.openPosition = null;
    this.armed = new Map();
    this.takeProfitPlan = undefined;
    // 清理旧仓挂载的声明；同 ID 反手时，等待相反方向成交的新声明保留。
    for (const [id, exit] of this.exits) {
      if (
        exit.fromEntry === position.entryId &&
        exit.pendingDirection === undefined &&
        (exit.adjusted === true || (exit.takeProfitTiers !== undefined && armed.has(id)))
      )
        this.exits.delete(id);
    }
    this.recordFill(time, orderId, "close", side, price, position.size, fees, trigger, reason);
    this.trades.push(
      closedTrade(position, { price, time, orderId, trigger, reason }, fees, forfeited),
    );
  }

  private recordFill(
    time: number,
    orderId: string,
    action: "open" | "close",
    side: FillSide,
    price: BigNumber,
    size: BigNumber,
    fees: FillFees,
    trigger: FillTrigger,
    reason: string | null,
    positionChange?: Fill["positionChange"],
  ): void {
    this.fees = { hl: this.fees.hl.plus(fees.hl), builder: this.fees.builder.plus(fees.builder) };
    this.fills.push({
      time,
      orderId,
      action,
      side,
      price: price.toFixed(),
      size: size.toFixed(),
      notional: price.times(size).toFixed(),
      hlFee: fees.hl.toFixed(),
      builderFee: fees.builder.toFixed(),
      trigger,
      reason,
      ...(positionChange === undefined ? {} : { positionChange }),
    });
  }
}
