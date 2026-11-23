import BigNumber from "bignumber.js";

import type { Address, Cloid } from "@sigla/shared-kernel";
import { classifyReject } from "@sigla/trading-kernel";

import {
  computeMarketLimitPrice,
  MARKET_ORDER_TIF,
  type MarketOrderTif,
} from "../../../domain/calculators/marketOrder";
import { computeScaleLadder } from "../../../domain/calculators/scaleLadder";
import type { OrderSession } from "../../../domain/entities/OrderSession";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { TrailingRetracement } from "../../../domain/value-objects/trailingStop";
import type { OrderRecoveryRateBudget } from "./OrderRecoveryRateBudget";
import type { OrderRecoveryScheduler } from "./OrderRecoveryScheduler";

export type { OrderRecoveryScheduler } from "./OrderRecoveryScheduler";

export type PreparedOrderRole = "single" | "parent" | "tp" | "sl" | "scaleChild";

export interface PreparedOrderEntry {
  readonly cloid: Cloid;
  readonly role: PreparedOrderRole;
  readonly index: number;
  readonly market: PerpMarket;
  readonly side: "buy" | "sell";
  readonly size: string;
  readonly price: string;
  readonly reduceOnly: boolean;
  readonly type:
    | { readonly kind: "limit"; readonly tif: "Gtc" | "Ioc" | "Alo" | MarketOrderTif }
    | {
        readonly kind: "trigger";
        readonly triggerPrice: string;
        readonly isMarket: boolean;
        readonly tpsl: "tp" | "sl";
      };
}

export type OrderGrouping = "na" | "normalTpsl" | "positionTpsl";

/**
 * 一次签名的多单批量（Close All 跨币平仓 / 持仓 TP/SL 组）：价与触发价已由上游按方向规整到
 * 合法 tick，这里只做 wire 序列化（`toWirePrice` 不合法即抛），与单票共用提交 / 恢复链路。
 */
export interface OrderBatchEntry {
  readonly market: PerpMarket;
  readonly side: "buy" | "sell";
  readonly size: string;
  readonly price: string;
  readonly reduceOnly: boolean;
  readonly type: PreparedOrderEntry["type"];
}

export interface OrderBatch {
  readonly grouping: OrderGrouping;
  readonly entries: ReadonlyArray<OrderBatchEntry>;
}

export type PreparedOrderSubmission =
  | {
      readonly action: "order";
      readonly grouping: OrderGrouping;
      readonly entries: ReadonlyArray<PreparedOrderEntry>;
    }
  | {
      readonly action: "twap";
      readonly market: PerpMarket;
      readonly side: "buy" | "sell";
      readonly size: string;
      readonly minutes: number;
      readonly randomize: boolean;
      readonly reduceOnly: boolean;
      readonly trigger?: { readonly price: string; readonly above: boolean };
      readonly priceBound?: string;
    }
  | {
      /**
       * HL 原生 `trailingStop` action —— 与 `order` 并列的独立一支，服务端持有并追踪水位线。
       * 无 cloid（不走 OrderSession）、无 builder、无 price（触发后固定 10% 滑点保护由服务端算）。
       */
      readonly action: "trailingStop";
      readonly market: PerpMarket;
      readonly side: "buy" | "sell";
      readonly size: string;
      readonly retracement: TrailingRetracement;
      readonly activationPrice: string | null;
      readonly reduceOnly: boolean;
    };

export type DirectOrderResult =
  | { readonly status: "resting"; readonly oid: number }
  | {
      readonly status: "filled";
      readonly oid: number;
      readonly totalSz: string;
      readonly avgPx: string;
    }
  | { readonly status: "accepted" }
  | { readonly status: "rejected"; readonly reason: string };

export type DirectSubmissionResult =
  | { readonly action: "order"; readonly results: ReadonlyArray<DirectOrderResult | undefined> }
  | { readonly action: "twap"; readonly twapId: number }
  | { readonly action: "trailingStop"; readonly oid: number };

export interface OrderSubmissionWriter {
  write(submission: PreparedOrderSubmission): Promise<DirectSubmissionResult>;
  /** 本次签名的 agent 地址（ADR-0187：签名者身份是 writer 的事实，随提交结果报出，壳不传）。 */
  signerAddress(): Promise<Address>;
}

export type OrderAuthority =
  | { readonly status: "unknownOid" }
  | {
      readonly status: "existing";
      readonly orderStatus: string;
      readonly oid?: number;
      readonly remainingSize?: string;
    }
  | { readonly status: "rejected"; readonly orderStatus: string; readonly reason?: string };

export interface OrderStatusReader {
  read(cloid: Cloid): Promise<OrderAuthority>;
}

export interface OrderRecoveryPolicy {
  /** 相对恢复起点的绝对查询时点；由 #130 testnet 样本推导。 */
  readonly queryScheduleMs: ReadonlyArray<number>;
  readonly maxConcurrency: number;
  readonly deadlineMs: number;
  readonly queryWeight: number;
}

export type OrderSubmissionPhase = "confirming" | "reconciling";

/** 一条腿可查询的订单身份（准备好的条目与回包里的 attempt 都带）。 */
type AttemptIdentity = Pick<PreparedOrderEntry, "cloid" | "role" | "index">;

export interface AttemptOutcome {
  readonly cloid: Cloid;
  readonly role: PreparedOrderRole;
  readonly index: number;
  readonly status: "accepted" | "rejected" | "unknown";
  readonly orderStatus?: string;
  readonly oid?: number;
  readonly reason?: string;
  readonly filledSize?: string;
  readonly averagePrice?: string;
}

export type OrderSubmissionOutcome =
  | {
      readonly status: "accepted";
      readonly acceptance: "all" | "partial";
      readonly attempts: ReadonlyArray<AttemptOutcome>;
      readonly twapId?: number;
      /** trailingStop action 的服务端 oid（无 cloid 路径的唯一受理凭据）。 */
      readonly oid?: number;
    }
  | {
      readonly status: "rejected";
      readonly attempts: ReadonlyArray<AttemptOutcome>;
      readonly reason?: string;
      /** `false` = 请求确定没发出（签名 / 本地校验失败），可安全重试（ADR-0187 `notSent`）；缺省即已发出。 */
      readonly requestSent?: false;
    }
  | { readonly status: "unknown"; readonly attempts: ReadonlyArray<AttemptOutcome> };

export class OrderWriteError extends Error {
  readonly kind: "preDispatch" | "rejected" | "ambiguous";

  constructor(
    kind: "preDispatch" | "rejected" | "ambiguous",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "OrderWriteError";
    this.kind = kind;
  }
}

export interface OrderSubmitterDeps {
  readonly session: OrderSession;
  readonly writer: OrderSubmissionWriter;
  readonly statusReader: OrderStatusReader;
  readonly scheduler: OrderRecoveryScheduler;
  readonly rateBudget: OrderRecoveryRateBudget;
  readonly recovery: OrderRecoveryPolicy;
}

export class OrderSubmitter {
  private readonly session: OrderSession;
  private readonly writer: OrderSubmissionWriter;
  private readonly statusReader: OrderStatusReader;
  private readonly scheduler: OrderRecoveryScheduler;
  private readonly rateBudget: OrderRecoveryRateBudget;
  private readonly recovery: OrderRecoveryPolicy;

  constructor(deps: OrderSubmitterDeps) {
    if (!Number.isInteger(deps.recovery.maxConcurrency) || deps.recovery.maxConcurrency < 1) {
      throw new RangeError("Order recovery concurrency must be a positive integer");
    }
    if (!Number.isInteger(deps.recovery.deadlineMs) || deps.recovery.deadlineMs < 1) {
      throw new RangeError("Order recovery deadline must be a positive integer");
    }
    if (!Number.isInteger(deps.recovery.queryWeight) || deps.recovery.queryWeight < 1) {
      throw new RangeError("Order recovery query weight must be a positive integer");
    }
    if (
      deps.recovery.queryScheduleMs.some(
        (offsetMs, index, schedule) =>
          !Number.isInteger(offsetMs) ||
          offsetMs < 0 ||
          offsetMs >= deps.recovery.deadlineMs ||
          (index > 0 && offsetMs < (schedule[index - 1] ?? 0)),
      )
    ) {
      throw new RangeError("Order recovery query schedule must be ordered within the deadline");
    }
    this.session = deps.session;
    this.writer = deps.writer;
    this.statusReader = deps.statusReader;
    this.scheduler = deps.scheduler;
    this.rateBudget = deps.rateBudget;
    this.recovery = deps.recovery;
  }

  /** 本次签名者（委托 writer）；提交编排据此识别「本 agent 失效」类拒单。 */
  signerAddress(): Promise<Address> {
    return this.writer.signerAddress();
  }

  submit(
    vars: PlaceOrderVars,
    onPhase?: (phase: OrderSubmissionPhase) => void,
  ): Promise<OrderSubmissionOutcome> {
    return this.run(() => prepareOrderSubmission(vars, this.session), onPhase);
  }

  /** 批量提交（{@link OrderBatch}）：结果不明同样按 cloid 回读，不把传输失败当拒绝。空批不发请求。 */
  async submitBatch(
    batch: OrderBatch,
    onPhase?: (phase: OrderSubmissionPhase) => void,
  ): Promise<OrderSubmissionOutcome> {
    if (batch.entries.length === 0) return { status: "rejected", attempts: [], requestSent: false };
    return this.run(() => prepareBatchSubmission(batch, this.session), onPhase);
  }

  private async run(
    prepare: () => PreparedOrderSubmission,
    onPhase?: (phase: OrderSubmissionPhase) => void,
  ): Promise<OrderSubmissionOutcome> {
    let prepared: PreparedOrderSubmission;
    try {
      prepared = prepare();
    } catch (error) {
      // 写前准备失败（变量非法等）确定没发请求：按 preDispatch 抛，编排层归 `notSent`。
      throw new OrderWriteError(
        "preDispatch",
        error instanceof Error ? error.message : "Order request was not prepared",
        { cause: error },
      );
    }
    onPhase?.("confirming");
    try {
      const direct = await this.writer.write(prepared);
      return this.resolveDirect(prepared, direct, onPhase);
    } catch (error) {
      if (!(error instanceof OrderWriteError)) throw error;
      if (error.kind === "preDispatch") return this.rejectWrite(prepared, error.message, false);
      if (error.kind === "rejected") return this.rejectWrite(prepared, error.message, true);
      return this.recover(prepared, onPhase);
    }
  }

  private async resolveDirect(
    prepared: PreparedOrderSubmission,
    direct: DirectSubmissionResult,
    onPhase?: (phase: OrderSubmissionPhase) => void,
  ): Promise<OrderSubmissionOutcome> {
    if (prepared.action === "twap") {
      if (direct.action !== "twap") return { status: "unknown", attempts: [] };
      return { status: "accepted", acceptance: "all", attempts: [], twapId: direct.twapId };
    }
    if (prepared.action === "trailingStop") {
      // 无 cloid ⇒ 没有可对账的 attempt；direct ack 的 oid 就是唯一权威（同 TWAP 的 twapId）。
      if (direct.action !== "trailingStop") return { status: "unknown", attempts: [] };
      return { status: "accepted", acceptance: "all", attempts: [], oid: direct.oid };
    }
    if (direct.action !== "order") return this.recover(prepared, onPhase);

    // normalTpsl：父单被明确拒绝（零成交）⇒ HL 不创建子单，只回 1 条 error status。
    // 子单缺 status 是确定的「随父单未下」，不是未知态；不进 recover，避免劝阻重下。
    const parentRejection =
      prepared.grouping === "normalTpsl"
        ? this.findParentRejection(prepared.entries, direct.results)
        : undefined;
    const outcomes = prepared.entries.map((entry, index) => {
      const result = direct.results[index];
      if (result) return this.applyDirect(entry, result);
      if (parentRejection && entry.role !== "parent") {
        this.session.markRejected(entry.cloid);
        return {
          ...this.attemptIdentity(entry),
          status: "rejected" as const,
          orderStatus: "parentRejected",
          reason: parentRejection.reason,
        };
      }
      return this.unknownAttempt(entry);
    });
    if (outcomes.some((outcome) => outcome.status === "unknown")) {
      return this.recover(prepared, onPhase, outcomes);
    }
    return aggregateOutcomes(outcomes, isScaleSubmission(prepared));
  }

  private findParentRejection(
    entries: ReadonlyArray<PreparedOrderEntry>,
    results: ReadonlyArray<DirectOrderResult | undefined>,
  ): Extract<DirectOrderResult, { status: "rejected" }> | undefined {
    const parent = entries.find((entry) => entry.role === "parent");
    const result = parent ? results[parent.index] : undefined;
    return result?.status === "rejected" ? result : undefined;
  }

  private applyDirect(entry: PreparedOrderEntry, result: DirectOrderResult): AttemptOutcome {
    if (result.status === "resting") {
      this.session.confirmOpen(entry.cloid, result.oid);
      return this.acceptedAttempt(entry, "open", result.oid);
    }
    if (result.status === "filled") {
      this.session.markFilled(entry.cloid);
      return {
        ...this.acceptedAttempt(entry, "filled", result.oid),
        filledSize: result.totalSz,
        averagePrice: result.avgPx,
      };
    }
    if (result.status === "accepted") {
      this.session.markAccepted(entry.cloid);
      return this.acceptedAttempt(entry, "accepted");
    }
    this.session.markRejected(entry.cloid);
    return {
      ...this.attemptIdentity(entry),
      status: "rejected",
      orderStatus: "rejected",
      reason: result.reason,
    };
  }

  private async recover(
    prepared: PreparedOrderSubmission,
    onPhase?: (phase: OrderSubmissionPhase) => void,
    initial?: ReadonlyArray<AttemptOutcome>,
  ): Promise<OrderSubmissionOutcome> {
    // 无 cloid 的 action（twap / trailingStop）没有可查询的订单身份，恢复路径不适用。
    if (prepared.action !== "order") return { status: "unknown", attempts: [] };
    onPhase?.("reconciling");
    const outcomes = initial
      ? [...initial]
      : prepared.entries.map((entry) => this.unknownAttempt(entry));
    for (const entry of prepared.entries) {
      const current = outcomes[entry.index];
      if (current?.status === "unknown") this.session.markUnknown(entry.cloid);
    }
    await this.readAuthorities(prepared.entries, outcomes);
    return aggregateOutcomes(outcomes, isScaleSubmission(prepared));
  }

  /**
   * 结果不明之后的补查（ADR-0204 决策 3）：对 `unknown` 回包里仍不明的腿再跑一轮同一套有界回读。
   * 得出结论即返回 accepted / rejected，仍查不到则仍是 unknown。无 cloid 的 action（twap /
   * trailingStop）没有可查询的订单身份，原样返回。
   */
  async reconcile(
    outcome: Extract<OrderSubmissionOutcome, { readonly status: "unknown" }>,
  ): Promise<OrderSubmissionOutcome> {
    if (outcome.attempts.length === 0) return outcome;
    const outcomes = [...outcome.attempts];
    await this.readAuthorities(outcomes, outcomes);
    return aggregateOutcomes(
      outcomes,
      outcomes.some((attempt) => attempt.role === "scaleChild"),
    );
  }

  /** 按恢复策略的时点逐轮读权威状态，原地改写 `outcomes` 里仍为 unknown 的腿。 */
  private async readAuthorities(
    entries: ReadonlyArray<AttemptIdentity>,
    outcomes: AttemptOutcome[],
  ): Promise<void> {
    const startedAtMs = this.scheduler.now();
    const deadlineAtMs = startedAtMs + this.recovery.deadlineMs;
    for (const offsetMs of this.recovery.queryScheduleMs) {
      const shouldContinue = await this.waitForQueryOffset(startedAtMs, deadlineAtMs, offsetMs);
      if (!shouldContinue) break;
      const unresolved = entries.filter((entry) => outcomes[entry.index]?.status === "unknown");
      if (unresolved.length === 0) break;
      await mapWithConcurrency(unresolved, this.recovery.maxConcurrency, async (entry) => {
        const authority = await this.readAuthorityBeforeDeadline(entry.cloid, deadlineAtMs);
        if (!authority || authority.status === "unknownOid") return;
        if (authority.status === "rejected") {
          this.session.markRejected(entry.cloid);
          outcomes[entry.index] = {
            ...this.attemptIdentity(entry),
            status: "rejected",
            orderStatus: authority.orderStatus,
            ...(authority.reason ? { reason: authority.reason } : {}),
          };
          return;
        }
        if (authority.orderStatus === "open" && authority.oid !== undefined) {
          this.session.confirmOpen(entry.cloid, authority.oid);
        } else if (authority.orderStatus === "filled") {
          this.session.markFilled(entry.cloid);
        } else {
          this.session.markAccepted(entry.cloid);
        }
        outcomes[entry.index] = this.acceptedAttempt(entry, authority.orderStatus, authority.oid);
      });
      if (outcomes.every((outcome) => outcome.status !== "unknown")) break;
    }
  }

  private async waitForQueryOffset(
    startedAtMs: number,
    deadlineAtMs: number,
    offsetMs: number,
  ): Promise<boolean> {
    const waitMs = Math.max(0, startedAtMs + offsetMs - this.scheduler.now());
    if (waitMs === 0) return this.scheduler.now() < deadlineAtMs;
    const result = await this.scheduler.runBeforeDeadline(deadlineAtMs, () =>
      this.scheduler.wait(waitMs),
    );
    return result.status === "completed" && this.scheduler.now() < deadlineAtMs;
  }

  private async readAuthorityBeforeDeadline(
    cloid: Cloid,
    deadlineAtMs: number,
  ): Promise<OrderAuthority | undefined> {
    const nowMs = this.scheduler.now();
    if (nowMs >= deadlineAtMs) return undefined;
    if (!this.rateBudget.tryConsume(this.recovery.queryWeight, nowMs)) return undefined;
    try {
      const result = await this.scheduler.runBeforeDeadline(deadlineAtMs, () =>
        this.statusReader.read(cloid),
      );
      return result.status === "completed" ? result.value : undefined;
    } catch {
      // transport failure 没有提供权威事实，保持 unknown 进入下一轮。
      return undefined;
    }
  }

  private rejectWrite(
    prepared: PreparedOrderSubmission,
    reason: string,
    requestSent: boolean,
  ): OrderSubmissionOutcome {
    const notSent = requestSent ? {} : { requestSent: false as const };
    if (prepared.action !== "order")
      return { status: "rejected", attempts: [], reason, ...notSent };
    const attempts = prepared.entries.map((entry) => {
      this.session.markRejected(entry.cloid);
      return {
        ...this.attemptIdentity(entry),
        status: "rejected" as const,
        orderStatus: requestSent ? "writeRejected" : "preDispatchRejected",
        reason,
      };
    });
    return { status: "rejected", attempts, reason, ...notSent };
  }

  private acceptedAttempt(
    entry: AttemptIdentity,
    orderStatus: string,
    oid?: number,
  ): AttemptOutcome {
    return {
      ...this.attemptIdentity(entry),
      status: "accepted",
      orderStatus,
      ...(oid !== undefined ? { oid } : {}),
    };
  }

  private unknownAttempt(entry: PreparedOrderEntry): AttemptOutcome {
    return { ...this.attemptIdentity(entry), status: "unknown" };
  }

  private attemptIdentity(entry: AttemptIdentity) {
    return { cloid: entry.cloid, role: entry.role, index: entry.index };
  }
}

export function prepareOrderSubmission(
  vars: PlaceOrderVars,
  session: OrderSession,
): PreparedOrderSubmission {
  const reduceOnly = vars.reduceOnly ?? false;
  if (vars.kind === "twap") {
    return {
      action: "twap",
      market: vars.market,
      side: vars.side,
      size: vars.market.formatSize(vars.size),
      minutes: vars.minutes,
      randomize: vars.randomize,
      reduceOnly,
      ...(vars.trigger
        ? {
            trigger: {
              price: vars.market.roundToValidTick(vars.trigger.price, vars.side),
              above: vars.trigger.above,
            },
          }
        : {}),
      ...(vars.priceBound
        ? { priceBound: vars.market.roundToValidTick(vars.priceBound, vars.side) }
        : {}),
    };
  }
  if (vars.kind === "trailingStop") {
    return {
      action: "trailingStop",
      market: vars.market,
      side: vars.side,
      size: vars.market.formatSize(vars.size),
      retracement: vars.retracement,
      activationPrice:
        vars.activationPrice === null
          ? null
          : vars.market.roundToValidTick(vars.activationPrice, vars.side),
      reduceOnly,
    };
  }
  if (vars.kind === "scale") {
    const ladder = computeScaleLadder(
      {
        side: vars.side,
        startPrice: vars.startPrice,
        endPrice: vars.endPrice,
        totalOrders: vars.totalOrders,
        sizeSkew: vars.sizeSkew,
        totalSize: vars.size,
      },
      vars.market,
    );
    // 0 量腿出现 = 草稿评估（belowMinNotional）漏网的不变量破坏：fail closed，不静默少下单（SIGLA-1127）。
    if (!ladder.valid || ladder.suborders.some((suborder) => suborder.size.lte(0))) {
      throw new Error("Invalid scale ladder");
    }
    return {
      action: "order",
      grouping: "na",
      entries: ladder.suborders.map((suborder, index) =>
        prepareEntry(session, {
          role: "scaleChild",
          index,
          market: vars.market,
          side: vars.side,
          size: vars.market.formatSize(suborder.size),
          price: vars.market.roundToValidTick(suborder.price, vars.side),
          reduceOnly,
          type: { kind: "limit", tif: vars.tif },
        }),
      ),
    };
  }

  const price =
    vars.kind === "market"
      ? computeMarketLimitPrice(vars.market, vars.side, vars.mid, vars.slippageBps)
      : vars.kind === "trigger"
        ? vars.limitPrice
        : vars.price;
  const parent = prepareEntry(session, {
    role: vars.kind === "limit" || vars.kind === "market" ? "parent" : "single",
    index: 0,
    market: vars.market,
    side: vars.side,
    size: vars.market.formatSize(vars.size),
    price: vars.market.roundToValidTick(price, vars.side),
    reduceOnly,
    type:
      vars.kind === "trigger"
        ? {
            kind: "trigger",
            triggerPrice: vars.market.roundToValidTick(vars.triggerPrice, vars.side),
            isMarket: vars.isMarket,
            tpsl: vars.tpsl,
          }
        : { kind: "limit", tif: vars.kind === "market" ? MARKET_ORDER_TIF : vars.tif },
    ...(vars.kind === "limit" && vars.cloid !== undefined ? { cloid: vars.cloid } : {}),
  });
  const attached = vars.kind === "limit" || vars.kind === "market" ? (vars.attachedTpsl ?? []) : [];
  if (attached.length === 0) {
    return {
      action: "order",
      grouping: "na",
      entries: [{ ...parent, role: "single" }],
    };
  }
  // 依附子单是**退出方向**的 reduce-only 单——限价与触发价都按子单自己的 side 规整，
  // 不是父单的 vars.side（ADR-0134 决策 1）。
  const childSide = vars.side === "buy" ? ("sell" as const) : ("buy" as const);
  const children = attached.map((leg, childIndex) =>
    prepareEntry(session, {
      role: leg.kind,
      index: childIndex + 1,
      market: vars.market,
      side: childSide,
      size: vars.market.formatSize(vars.size),
      price: vars.market.roundToValidTick(leg.limitPrice, childSide),
      reduceOnly: true,
      type: {
        kind: "trigger",
        triggerPrice: vars.market.roundToValidTick(leg.triggerPrice, childSide),
        isMarket: leg.isMarket,
        tpsl: leg.kind,
      },
    }),
  );
  return { action: "order", grouping: "normalTpsl", entries: [parent, ...children] };
}

export function prepareBatchSubmission(
  batch: OrderBatch,
  session: OrderSession,
): PreparedOrderSubmission {
  // 🔴 整批先序列化再登记：`toWirePrice` / `formatSize` 对非法输入抛错，先登记再抛会把 cloid
  // 永久留在 pending（reconcile 刻意不清 pending），任一腿非法都不留残 cloid。
  const wires = batch.entries.map((entry) => ({
    ...entry,
    size: formatBatchSize(entry, batch.grouping),
    price: entry.market.toWirePrice(entry.price),
    type:
      entry.type.kind === "trigger"
        ? { ...entry.type, triggerPrice: entry.market.toWirePrice(entry.type.triggerPrice) }
        : entry.type,
  }));
  return {
    action: "order",
    grouping: batch.grouping,
    entries: wires.map((wire, index) =>
      prepareEntry(session, {
        ...wire,
        role: wire.type.kind === "trigger" ? wire.type.tpsl : "single",
        index,
      }),
    ),
  };
}

/** `positionTpsl` 的 size 0 = 跟随整仓（HL 协议语义），不按 lot 规整。 */
function formatBatchSize(entry: OrderBatchEntry, grouping: OrderGrouping): string {
  if (grouping === "positionTpsl" && new BigNumber(entry.size).isZero()) return "0";
  return entry.market.formatSize(entry.size);
}

function prepareEntry(
  session: OrderSession,
  entry: Omit<PreparedOrderEntry, "cloid"> & { readonly cloid?: Cloid },
): PreparedOrderEntry {
  return { ...entry, cloid: session.register(entry.market.coin, entry.cloid).cloid };
}

function aggregateOutcomes(
  outcomes: ReadonlyArray<AttemptOutcome>,
  rejectPartialMinNotional = false,
): OrderSubmissionOutcome {
  if (outcomes.some((outcome) => outcome.status === "unknown")) {
    return { status: "unknown", attempts: outcomes };
  }
  const accepted = outcomes.filter((outcome) => outcome.status === "accepted").length;
  const reason = outcomes.find((outcome) => outcome.reason)?.reason;
  const hasMinNotionalRejection =
    rejectPartialMinNotional &&
    outcomes.some(
      (outcome) =>
        outcome.status === "rejected" &&
        outcome.reason !== undefined &&
        classifyReject(outcome.reason).kind === "minNotional",
    );
  if (accepted === 0 || hasMinNotionalRejection) {
    return { status: "rejected", attempts: outcomes, ...(reason ? { reason } : {}) };
  }
  return {
    status: "accepted",
    acceptance: accepted === outcomes.length ? "all" : "partial",
    attempts: outcomes,
  };
}

function isScaleSubmission(prepared: PreparedOrderSubmission): boolean {
  return (
    prepared.action === "order" && prepared.entries.some((entry) => entry.role === "scaleChild")
  );
}

async function mapWithConcurrency<T>(
  values: ReadonlyArray<T>,
  concurrency: number,
  run: (value: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (nextIndex < values.length) {
      const value = values[nextIndex];
      nextIndex += 1;
      if (value !== undefined) await run(value);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => worker()),
  );
}
