import BigNumber from "bignumber.js";

import { L1ActionError, type Cloid, type L1ActionFailureKind } from "@sigla/shared-kernel";

import { CHASE_ID_GRANULARITY_MS, chaseIdFromCloidParts, encodeChaseCloid } from "./chaseCloid";
import { classifyChaseSubmissionFailure } from "./chaseFailurePolicy";
import type {
  ChaseFailureNotice,
  ChaseFillNotice,
  ChaseFillUpdate,
  ChaseId,
  ChaseTerminatedNotice,
} from "./chaseNotices.types";
import {
  decideChasePrice,
  type ChaseBbo,
  type ChaseMarket,
  type ChaseSide,
} from "./chasePriceDecision";

export type { ChaseId, ChaseTerminatedNotice } from "./chaseNotices.types";
export type { ChaseSide } from "./chasePriceDecision";

export interface ChasePlaceOrder<M extends ChaseMarket = ChaseMarket> {
  readonly kind: "limit";
  readonly market: M;
  readonly side: ChaseSide;
  readonly size: string;
  readonly price: string;
  readonly tif: "Alo";
  readonly reduceOnly: boolean;
  readonly cloid: Cloid;
}

export interface ChaseLeg {
  readonly cloid: Cloid;
  readonly oid: number;
  readonly price: string;
  readonly size: string;
}

export interface ChaseSession<M extends ChaseMarket = ChaseMarket> {
  readonly chaseId: ChaseId;
  readonly market: M;
  readonly side: ChaseSide;
  readonly totalSize: string;
  readonly remainingSize: string;
  readonly filledNotional: string;
  readonly reduceOnly: boolean;
  readonly boundaryPrice: BigNumber | null;
  readonly currentLeg: ChaseLeg | null;
  readonly createdAt: number;
  readonly endedAt?: number;
  readonly status: "active" | "completed" | "stopped";
  readonly failureReason?: string;
}

export interface ChaseBboSource<M extends ChaseMarket = ChaseMarket> {
  read(market: M): ChaseBbo | undefined;
  /** 会话持有输入，与展示订阅独立；不需要订阅的静态源可省略。 */
  retain?(market: M): () => void;
}

export interface ChaseClock {
  now(): number;
  every(intervalMs: number, callback: () => Promise<void>): () => void;
}

export type ChaseSubmitResult =
  | { readonly status: "accepted"; readonly cloid: Cloid; readonly oid: number }
  | {
      readonly status: "filled";
      readonly cloid: Cloid;
      readonly size: string;
      readonly averagePrice: string;
    }
  | { readonly status: "rejected"; readonly reason: string; readonly requestSent?: boolean }
  | {
      readonly status: "unknown";
      readonly cloid?: Cloid;
      /**
       * 该腿签名时的协议 `expiresAfter`（ms epoch，由提交方适配层算好传入；SIGLA-1319）。
       * 过了这个时刻权威状态仍是 unknownOid，HL 保证这条 action 已被拒收——可安全判死,不留孤儿腿。
       * 缺省（Transaction Delay Protection 关）时 runner 退回墙钟兜底，不再无界等待。
       */
      readonly expiresAtMs?: number;
    };

export interface ChaseOrderSubmitter<M extends ChaseMarket = ChaseMarket> {
  submit(vars: ChasePlaceOrder<M>): Promise<ChaseSubmitResult>;
}

export interface ChaseOrderCanceler<M extends ChaseMarket = ChaseMarket> {
  /** Promise 只可在旧腿已进入权威终态后 resolve。 */
  cancelAndWaitForTerminal(market: M, leg: ChaseLeg): Promise<{ readonly remainingSize: string }>;
}

export type ChaseUnknownResolution =
  | { readonly status: "unknown" }
  | { readonly status: "open"; readonly oid: number }
  | { readonly status: "terminal"; readonly remainingSize: string }
  | { readonly status: "rejected"; readonly reason: string };

export interface ChaseUnknownResolver<M extends ChaseMarket = ChaseMarket> {
  resolve(market: M, cloid: Cloid): Promise<ChaseUnknownResolution>;
}

interface OrphanLeg<M extends ChaseMarket> {
  readonly market: M;
  readonly cloid: Cloid;
  readonly price: string;
  readonly size: string;
}

/**
 * 启动放弃等待、但首腿仍可能晚到落地（已登记孤儿腿看守）：结果不明（`ambiguous`），另带该腿 cloid，
 * 调用方据此把看守读到的权威结论对回本次写（ADR-0204 未决写尝试的解除）。
 */
export class ChaseStartupUnconfirmedError extends L1ActionError {
  readonly cloid: Cloid;

  constructor(message: string, cloid: Cloid) {
    super("ambiguous", message);
    this.name = "ChaseStartupUnconfirmedError";
    this.cloid = cloid;
  }
}

/**
 * 写编排的孤儿腿识别函数（注入 account `runTrackedWrite` 的 `orphanCloidOf`）：Chase 起单回执不明时
 * 返回孤儿腿 cloid，其余错误 undefined。account 不值依赖 trading-kernel（ADR-0323 §1）。
 */
export function chaseOrphanCloidOf(error: unknown): Cloid | undefined {
  return error instanceof ChaseStartupUnconfirmedError ? error.cloid : undefined;
}

export interface ChaseRunnerDeps<M extends ChaseMarket = ChaseMarket> {
  readonly bbo: ChaseBboSource<M>;
  readonly clock: ChaseClock;
  readonly submitter: ChaseOrderSubmitter<M>;
  readonly canceler: ChaseOrderCanceler<M>;
  readonly unknownResolver?: ChaseUnknownResolver<M>;
  readonly nextNonce?: () => number;
}

export interface StartChaseInput<M extends ChaseMarket = ChaseMarket> {
  readonly market: M;
  readonly side: ChaseSide;
  readonly size: string;
  readonly reduceOnly: boolean;
  readonly boundaryPrice: BigNumber | null;
}

type ChaseSessionBase<M extends ChaseMarket> = Omit<
  ChaseSession<M>,
  "currentLeg" | "status" | "endedAt" | "failureReason"
>;

interface ChaseStartup<M extends ChaseMarket> extends ChaseSessionBase<M> {
  readonly resolve: (chaseId: ChaseId) => void;
  readonly reject: (error: Error) => void;
  submitAttempts: number;
}

const MAX_STARTUP_SUBMIT_ATTEMPTS = 3;

/**
 * 首腿 unknown 且提交方没给 `expiresAtMs`（Transaction Delay Protection 关）时的墙钟保底——
 * 没有协议保证也不能无界等（SIGLA-1319 卡死根因）。够不上协议 deadline 的精度，只求有界终态。
 */
const STARTUP_UNKNOWN_FALLBACK_TIMEOUT_MS = 20_000;

interface StartupUnknownLeg {
  readonly cloid: Cloid;
  readonly price: string;
  readonly size: string;
  readonly firstSeenAtMs: number;
  readonly expiresAtMs?: number;
}

/** 浏览器常驻的 Chase application service；React 只负责装配端口与生命周期。 */
export class ChaseRunner<M extends ChaseMarket = ChaseMarket> {
  private readonly deps: ChaseRunnerDeps<M>;
  private readonly sessions = new Map<ChaseId, ChaseSession<M>>();
  private readonly bboReleases = new Map<ChaseId, () => void>();
  private readonly startups = new Map<ChaseId, ChaseStartup<M>>();
  private readonly chaseByCloid = new Map<Cloid, ChaseId>();
  private readonly actualFilledByCloid = new Map<Cloid, BigNumber>();
  private readonly actualNotionalByCloid = new Map<Cloid, BigNumber>();
  private readonly appliedFilledByCloid = new Map<Cloid, BigNumber>();
  private readonly processedFills = new Set<string>();
  private readonly directlyFilledCloids = new Set<Cloid>();
  private readonly pendingFillsByCloid = new Map<Cloid, ChaseFillUpdate[]>();
  private readonly inFlight = new Set<ChaseId>();
  private readonly inFlightOperations = new Map<ChaseId, Promise<void>>();
  private readonly terminating = new Set<ChaseId>();
  private readonly retryOnNextTick = new Set<ChaseId>();
  private readonly unknownLegs = new Map<ChaseId, Omit<ChaseLeg, "oid">>();
  private readonly startupUnknownLegs = new Map<ChaseId, StartupUnknownLeg>();
  /** 启动 unknown 腿过了有界终态仍没协议保证判死时的晚到看守——落地就撤，不留孤儿挂单。 */
  private readonly orphanLegs = new Map<Cloid, OrphanLeg<M>>();
  private readonly orphanLegsInFlight = new Set<Cloid>();
  /** Runner 自己发起的 cancel（reprice / terminate）在途的腿 cloid；外部终态侦测靠它排除自撤误判。 */
  private readonly selfCancelingCloids = new Set<Cloid>();
  /** 腿从权威 open orders 消失、待下一次 advance 核实终态的会话；值是触发时的腿 cloid（核实时校验未过期）。 */
  private readonly pendingExternalTermination = new Map<ChaseId, Cloid>();
  private readonly listeners = new Set<() => void>();
  private readonly failureListeners = new Set<(notice: ChaseFailureNotice) => void>();
  private readonly fillListeners = new Set<(notice: ChaseFillNotice<M>) => void>();
  private readonly terminatedListeners = new Set<(notice: ChaseTerminatedNotice) => void>();
  private readonly nonceByChase = new Map<ChaseId, number>();
  private readonly nextLegIndexByChase = new Map<ChaseId, number>();
  private snapshot: ReadonlyArray<ChaseSession<M>> = [];
  private nextId = 1;
  private stopClock: (() => void) | null = null;

  constructor(deps: ChaseRunnerDeps<M>) {
    this.deps = deps;
  }

  async start(input: StartChaseInput<M>): Promise<ChaseId> {
    const size = new BigNumber(input.size);
    if (!size.isFinite() || size.lte(0)) {
      throw new L1ActionError("preDispatch", "Chase size must be positive");
    }
    const createdAt = this.deps.clock.now();
    let nonce: number | undefined;
    let chaseId: ChaseId | undefined;
    for (let attempt = 0; attempt <= 0xffff; attempt += 1) {
      const candidate = this.deps.nextNonce
        ? this.deps.nextNonce()
        : (this.nextId + attempt) % 0x8000;
      if (!Number.isInteger(candidate) || candidate < 0 || candidate > 0x7fff) {
        throw new L1ActionError("preDispatch", "Chase nonce must fit 15 bits");
      }
      const candidateId = chaseIdFromCloidParts(createdAt, candidate, CHASE_ID_GRANULARITY_MS);
      if (this.sessions.has(candidateId) || this.startups.has(candidateId)) continue;
      nonce = candidate;
      chaseId = candidateId;
      break;
    }
    if (nonce === undefined || chaseId === undefined)
      throw new L1ActionError("preDispatch", "Chase nonce space exhausted");
    this.nextId += 1;
    const releaseBbo = this.deps.bbo.retain?.(input.market);
    if (releaseBbo) this.bboReleases.set(chaseId, releaseBbo);
    const startupResult = new Promise<ChaseId>((resolve, reject) => {
      this.startups.set(chaseId, {
        chaseId,
        market: input.market,
        side: input.side,
        totalSize: input.market.formatSize(size),
        remainingSize: input.market.formatSize(size),
        filledNotional: "0",
        reduceOnly: input.reduceOnly,
        boundaryPrice: input.boundaryPrice,
        createdAt,
        resolve,
        reject,
        submitAttempts: 0,
      });
    });
    this.nonceByChase.set(chaseId, nonce);
    this.nextLegIndexByChase.set(chaseId, 0);
    this.ensureClock();
    await this.advance(chaseId, false);
    return startupResult;
  }

  get(chaseId: ChaseId): ChaseSession<M> | undefined {
    return this.sessions.get(chaseId);
  }

  active(): ReadonlyArray<ChaseSession<M>> {
    return [...this.sessions.values()].filter((session) => session.status === "active");
  }

  sessionsSnapshot(): ReadonlyArray<ChaseSession<M>> {
    return this.snapshot;
  }

  stopAll(): void {
    for (const chaseId of this.startups.keys()) {
      this.failStartup(chaseId, "Chase startup stopped because trading is unavailable");
    }
    let changed = false;
    for (const [chaseId, session] of this.sessions) {
      if (session.status !== "active") continue;
      this.sessions.set(chaseId, { ...session, status: "stopped", endedAt: this.deps.clock.now() });
      changed = true;
    }
    if (changed) this.publish();
    this.stopClockIfIdle();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeFailures(listener: (notice: ChaseFailureNotice) => void): () => void {
    this.failureListeners.add(listener);
    return () => this.failureListeners.delete(listener);
  }

  subscribeFills(listener: (notice: ChaseFillNotice<M>) => void): () => void {
    this.fillListeners.add(listener);
    return () => this.fillListeners.delete(listener);
  }

  /** 腿被外部撤掉/改掉触发会话自动终止时播报（toast `Chase order terminated.`）。 */
  subscribeTerminated(listener: (notice: ChaseTerminatedNotice) => void): () => void {
    this.terminatedListeners.add(listener);
    return () => this.terminatedListeners.delete(listener);
  }

  /**
   * 消费方（各 context Open Orders 订阅）报告「上一帧还在、这一帧权威簿上消失」的 cloid 集合。
   * Runner 自己 reprice/terminate 发起的 cancel 已登记在 `selfCancelingCloids`，在此被排除
   * ——避免把自己撤的腿误判成外部终态。命中的会话只打一个待核实标记，真正的终态判定（含部分成交
   * 账本）留给下一次 `advance`（与既有并发闸同一条路径，不单开一套状态机）。
   */
  reportDisappearedLegs(cloids: ReadonlyArray<Cloid>): void {
    for (const cloid of cloids) {
      if (this.selfCancelingCloids.has(cloid)) continue;
      const chaseId = this.chaseByCloid.get(cloid);
      if (!chaseId) continue;
      const session = this.sessions.get(chaseId);
      if (!session || session.status !== "active" || session.currentLeg?.cloid !== cloid) continue;
      this.pendingExternalTermination.set(chaseId, cloid);
      void this.advance(chaseId, false);
    }
  }

  async terminate(chaseId: ChaseId): Promise<void> {
    this.terminating.add(chaseId);
    await this.inFlightOperations.get(chaseId);
    const session = this.sessions.get(chaseId);
    try {
      if (!session || session.status === "completed") return;
      if (session.currentLeg) {
        const leg = session.currentLeg;
        this.selfCancelingCloids.add(leg.cloid);
        try {
          const terminal = await this.deps.canceler.cancelAndWaitForTerminal(session.market, leg);
          this.applyTerminalRemaining(chaseId, leg, terminal.remainingSize);
        } finally {
          this.selfCancelingCloids.delete(leg.cloid);
        }
      }
      const latest = this.sessions.get(chaseId);
      if (!latest || latest.status === "completed") return;
      this.sessions.set(chaseId, {
        ...latest,
        currentLeg: null,
        status: "stopped",
        endedAt: this.deps.clock.now(),
      });
      this.publish();
      this.stopClockIfIdle();
    } finally {
      this.terminating.delete(chaseId);
    }
  }

  destroy(): void {
    for (const chaseId of this.startups.keys()) {
      this.failStartup(chaseId, "Chase startup was interrupted");
    }
    this.stopClock?.();
    this.stopClock = null;
    for (const release of this.bboReleases.values()) release();
    this.bboReleases.clear();
    this.orphanLegs.clear();
  }

  private applyFill(
    chaseId: ChaseId,
    fillSize: BigNumber,
    price: string,
    quantityToDeduct: BigNumber,
  ): void {
    const session = this.sessions.get(chaseId);
    if (!session) return;
    if (
      !fillSize.isFinite() ||
      fillSize.lt(0) ||
      !quantityToDeduct.isFinite() ||
      quantityToDeduct.lt(0) ||
      (fillSize.isZero() && quantityToDeduct.isZero())
    )
      return;
    const remainingSize = BigNumber.maximum(
      new BigNumber(session.remainingSize).minus(quantityToDeduct),
      0,
    );
    const completed = remainingSize.isZero();
    const status = session.status === "active" && completed ? "completed" : session.status;
    this.sessions.set(chaseId, {
      ...session,
      remainingSize: completed ? "0" : session.market.formatSize(remainingSize),
      filledNotional: new BigNumber(session.filledNotional).plus(fillSize.times(price)).toFixed(),
      currentLeg: completed ? null : session.currentLeg,
      status,
      ...(completed ? { endedAt: this.deps.clock.now() } : {}),
    });
    this.publish();
    if (status === "completed") this.stopClockIfIdle();
  }

  recordFillByCloid(cloid: Cloid, fill: ChaseFillUpdate): void {
    const fillKey = `${cloid}:${fill.fillId}`;
    if (this.processedFills.has(fillKey) || this.directlyFilledCloids.has(cloid)) return;
    this.processedFills.add(fillKey);
    const chaseId = this.chaseByCloid.get(cloid);
    if (!chaseId) {
      const pending = this.pendingFillsByCloid.get(cloid) ?? [];
      this.pendingFillsByCloid.set(cloid, [...pending, fill]);
      return;
    }
    this.applyRecordedFill(chaseId, cloid, fill);
  }

  private applyRecordedFill(chaseId: ChaseId, cloid: Cloid, fill: ChaseFillUpdate): void {
    const session = this.sessions.get(chaseId);
    if (!session || session.status !== "active") return;
    const fillSize = new BigNumber(fill.size);
    const actualFilled = (this.actualFilledByCloid.get(cloid) ?? new BigNumber(0)).plus(fillSize);
    const actualNotional = (this.actualNotionalByCloid.get(cloid) ?? new BigNumber(0)).plus(
      fillSize.times(fill.price),
    );
    const appliedFilled = this.appliedFilledByCloid.get(cloid) ?? new BigNumber(0);
    const quantityToDeduct = BigNumber.maximum(actualFilled.minus(appliedFilled), 0);
    this.actualFilledByCloid.set(cloid, actualFilled);
    this.actualNotionalByCloid.set(cloid, actualNotional);
    this.appliedFilledByCloid.set(cloid, BigNumber.maximum(appliedFilled, actualFilled));
    this.applyFill(chaseId, fillSize, fill.price, quantityToDeduct);
    if (fill.isSnapshot || !fillSize.isFinite() || fillSize.lte(0)) return;
    const notice = {
      chaseId,
      market: session.market,
      side: session.side,
      size: fill.size,
      price: fill.price,
    };
    for (const listener of this.fillListeners) listener(notice);
  }

  private bindLeg(cloid: Cloid, chaseId: ChaseId): void {
    this.chaseByCloid.set(cloid, chaseId);
    const pending = this.pendingFillsByCloid.get(cloid) ?? [];
    this.pendingFillsByCloid.delete(cloid);
    for (const fill of pending) this.applyRecordedFill(chaseId, cloid, fill);
  }

  private ensureClock(): void {
    if (this.stopClock !== null) return;
    this.stopClock = this.deps.clock.every(1_000, async () => {
      const chaseIds = new Set([...this.startups.keys(), ...this.sessions.keys()]);
      for (const chaseId of chaseIds) await this.advance(chaseId, true);
      for (const cloid of [...this.orphanLegs.keys()]) await this.advanceOrphanLeg(cloid);
    });
  }

  private stopClockIfIdle(): void {
    this.releaseInactiveBbo();
    if (
      this.startups.size > 0 ||
      this.active().length > 0 ||
      this.orphanLegs.size > 0 ||
      this.stopClock === null
    )
      return;
    this.stopClock();
    this.stopClock = null;
  }

  /**
   * 启动放弃等待（无 `expiresAtMs` 协议保证、墙钟到期）后仍可能晚到落地的腿：权威一旦看到它
   * 挂上簿就立即撤掉，不能静默变成无人管理的挂单；终态（rejected/terminal）则直接摘掉看守。
   */
  private async advanceOrphanLeg(cloid: Cloid): Promise<void> {
    if (this.orphanLegsInFlight.has(cloid)) return;
    const leg = this.orphanLegs.get(cloid);
    if (!leg || !this.deps.unknownResolver) return;
    this.orphanLegsInFlight.add(cloid);
    try {
      let resolution: ChaseUnknownResolution;
      try {
        resolution = await this.deps.unknownResolver.resolve(leg.market, cloid);
      } catch {
        return;
      }
      if (!this.orphanLegs.has(cloid) || resolution.status === "unknown") return;
      this.orphanLegs.delete(cloid);
      if (resolution.status !== "open") return;
      try {
        await this.deps.canceler.cancelAndWaitForTerminal(leg.market, {
          cloid,
          oid: resolution.oid,
          price: leg.price,
          size: leg.size,
        });
      } catch {
        // best-effort：撤单失败不阻塞其它会话,留给权威 Open Orders 视图人工处理。
      }
    } finally {
      this.orphanLegsInFlight.delete(cloid);
      this.stopClockIfIdle();
    }
  }

  private async advance(chaseId: ChaseId, notifyFailure: boolean): Promise<void> {
    if (this.inFlight.has(chaseId) || this.terminating.has(chaseId)) return;
    this.inFlight.add(chaseId);
    const operation = this.advanceInFlight(chaseId, notifyFailure)
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : "Chase order failed";
        if (this.startups.has(chaseId)) this.failStartup(chaseId, reason);
        else this.stop(chaseId, reason);
      })
      .finally(() => {
        this.inFlight.delete(chaseId);
        this.inFlightOperations.delete(chaseId);
      });
    this.inFlightOperations.set(chaseId, operation);
    await operation;
  }

  private async advanceInFlight(chaseId: ChaseId, notifyFailure: boolean): Promise<void> {
    const startup = this.startups.get(chaseId);
    if (startup) {
      await this.advanceStartup(chaseId, startup);
      return;
    }
    const session = this.sessions.get(chaseId);
    if (!session || session.status !== "active") return;
    const unknownLeg = this.unknownLegs.get(chaseId);
    if (unknownLeg) {
      await this.resolveUnknownLeg(chaseId, session, unknownLeg);
      return;
    }
    const pendingTerminationCloid = this.pendingExternalTermination.get(chaseId);
    if (pendingTerminationCloid !== undefined) {
      this.pendingExternalTermination.delete(chaseId);
      if (session.currentLeg?.cloid === pendingTerminationCloid) {
        await this.resolveExternalLegTermination(chaseId, session, session.currentLeg);
      }
      return;
    }
    this.retryOnNextTick.delete(chaseId);
    const bbo = this.deps.bbo.read(session.market);
    if (!bbo) return;
    const decision = decideChasePrice({
      market: session.market,
      side: session.side,
      bbo,
      restingPrice: session.currentLeg ? new BigNumber(session.currentLeg.price) : null,
      boundaryPrice: session.boundaryPrice,
    });
    if (decision.kind === "noop") return;
    if (decision.kind === "reprice" && session.currentLeg) {
      const leg = session.currentLeg;
      this.selfCancelingCloids.add(leg.cloid);
      try {
        const terminal = await this.deps.canceler.cancelAndWaitForTerminal(session.market, leg);
        this.applyTerminalRemaining(chaseId, leg, terminal.remainingSize);
      } finally {
        this.selfCancelingCloids.delete(leg.cloid);
      }
      const afterCancel = this.sessions.get(chaseId);
      if (afterCancel) {
        this.sessions.set(chaseId, { ...afterCancel, currentLeg: null });
        this.publish();
      }
    }
    const latest = this.sessions.get(chaseId);
    if (!latest || latest.status !== "active") return;
    const submittedSize = latest.remainingSize;
    const cloid = this.nextLegCloid(chaseId, latest);
    // 进 wire 的价走「协议量化」门（side 必填）：买 floor / 卖 ceil，规整本身不损害用户（ADR-0134
    // 决策 1）。同一值同时写进 session leg，故只算一次——展示层读到的就是签掉的那个价。
    const price = latest.market.roundToValidTick(decision.price, latest.side);
    const result = await this.deps.submitter.submit({
      kind: "limit",
      market: latest.market,
      side: latest.side,
      size: latest.remainingSize,
      price,
      tif: "Alo",
      reduceOnly: latest.reduceOnly,
      cloid,
    });
    if (result.status === "filled") {
      this.bindLeg(result.cloid, chaseId);
      this.applyDirectFillAck(chaseId, result);
      return;
    }
    if (result.status !== "accepted") {
      const disposition = classifyChaseSubmissionFailure(result);
      if (disposition.kind === "retry") {
        this.retryOnNextTick.add(chaseId);
        return;
      }
      if (disposition.kind === "wait") {
        if (result.status === "unknown" && result.cloid) {
          this.bindLeg(result.cloid, chaseId);
          this.unknownLegs.set(chaseId, {
            cloid: result.cloid,
            price,
            size: submittedSize,
          });
          return;
        }
        this.stop(chaseId);
        return;
      }
      this.stop(chaseId, disposition.reason);
      if (notifyFailure) {
        for (const listener of this.failureListeners) {
          listener({ chaseId, reason: disposition.reason });
        }
      }
      return;
    }
    this.bindLeg(result.cloid, chaseId);
    const afterFills = this.sessions.get(chaseId);
    if (!afterFills || afterFills.status !== "active") return;
    this.sessions.set(chaseId, {
      ...afterFills,
      currentLeg: {
        cloid: result.cloid,
        oid: result.oid,
        price,
        size: submittedSize,
      },
    });
    this.publish();
  }

  private async advanceStartup(chaseId: ChaseId, startup: ChaseStartup<M>): Promise<void> {
    const unknownLeg = this.startupUnknownLegs.get(chaseId);
    if (unknownLeg) {
      await this.resolveStartupUnknown(chaseId, startup, unknownLeg);
      return;
    }
    const bbo = this.deps.bbo.read(startup.market);
    if (!bbo) return;
    const decision = decideChasePrice({
      market: startup.market,
      side: startup.side,
      bbo,
      restingPrice: null,
      boundaryPrice: startup.boundaryPrice,
    });
    if (decision.kind === "noop") return;
    const cloid = this.nextLegCloid(chaseId, startup);
    // 同 advance：进 wire 的价走「协议量化」门，side 必填（ADR-0134 决策 1）。
    const price = startup.market.roundToValidTick(decision.price, startup.side);
    startup.submitAttempts += 1;
    const result = await this.deps.submitter.submit({
      kind: "limit",
      market: startup.market,
      side: startup.side,
      size: startup.remainingSize,
      price,
      tif: "Alo",
      reduceOnly: startup.reduceOnly,
      cloid,
    });
    if (this.startups.get(chaseId) !== startup) return;
    if (result.status === "accepted") {
      this.activateStartup(chaseId, startup, {
        cloid: result.cloid,
        oid: result.oid,
        price,
        size: startup.remainingSize,
      });
      return;
    }
    if (result.status === "filled") {
      if (new BigNumber(result.size).lt(startup.remainingSize)) {
        this.failStartup(chaseId, "Chase startup fill was smaller than the requested size");
        return;
      }
      this.sessions.set(chaseId, {
        ...this.sessionBaseFromStartup(startup),
        currentLeg: null,
        status: "active",
      });
      this.bindLeg(result.cloid, chaseId);
      this.applyDirectFillAck(chaseId, result);
      this.finishStartup(chaseId, startup, false);
      return;
    }
    const disposition = classifyChaseSubmissionFailure(result);
    if (disposition.kind === "retry") {
      if (startup.submitAttempts < MAX_STARTUP_SUBMIT_ATTEMPTS) return;
      if (result.status === "rejected") this.failStartup(chaseId, result.reason, "rejected");
      else this.failStartup(chaseId, "Chase startup failed");
      return;
    }
    if (disposition.kind === "wait") {
      if (result.status === "unknown" && result.cloid) {
        this.startupUnknownLegs.set(chaseId, {
          cloid: result.cloid,
          price,
          size: startup.remainingSize,
          firstSeenAtMs: this.deps.clock.now(),
          ...(result.expiresAtMs !== undefined ? { expiresAtMs: result.expiresAtMs } : {}),
        });
        return;
      }
      this.failStartup(chaseId, "Chase startup result is unknown without a cloid");
      return;
    }
    this.failStartup(chaseId, disposition.reason, "rejected");
  }

  private async resolveStartupUnknown(
    chaseId: ChaseId,
    startup: ChaseStartup<M>,
    leg: StartupUnknownLeg,
  ): Promise<void> {
    if (!this.deps.unknownResolver) return;
    let resolution: ChaseUnknownResolution;
    try {
      resolution = await this.deps.unknownResolver.resolve(startup.market, leg.cloid);
    } catch {
      return;
    }
    if (this.startups.get(chaseId) !== startup) return;
    if (resolution.status === "unknown") {
      const deadline = leg.expiresAtMs ?? leg.firstSeenAtMs + STARTUP_UNKNOWN_FALLBACK_TIMEOUT_MS;
      if (this.deps.clock.now() < deadline) return;
      if (leg.expiresAtMs !== undefined) {
        // 协议保证：过了 expiresAfter 权威仍查不到,HL 必定已拒收这条 action,判死不留孤儿——
        // 确定没落地 ⇒ 按「未发出」归类,用户可放心重试。
        this.failStartup(
          chaseId,
          "Chase order could not be placed. Please try again.",
          "preDispatch",
        );
        return;
      }
      // 没有协议保证（用户关了 Transaction Delay Protection）：只能墙钟兜底,不能判定协议已拒收——
      // 这条 cloid 仍可能晚到落地,登记看守待权威确认后撤掉,不能变成无人管理的挂单。
      this.orphanLegs.set(leg.cloid, {
        market: startup.market,
        cloid: leg.cloid,
        price: leg.price,
        size: leg.size,
      });
      this.failStartup(
        chaseId,
        "Chase order could not be confirmed. Check Open Orders for its final state.",
        "ambiguous",
        leg.cloid,
      );
      return;
    }
    if (resolution.status === "open") {
      this.activateStartup(chaseId, startup, { ...leg, oid: resolution.oid });
      return;
    }
    if (resolution.status === "rejected") {
      this.failStartup(chaseId, resolution.reason, "rejected");
      return;
    }
    if (new BigNumber(resolution.remainingSize).isZero()) {
      this.sessions.set(chaseId, {
        ...this.sessionBaseFromStartup(startup),
        currentLeg: null,
        status: "active",
      });
      this.bindLeg(leg.cloid, chaseId);
      this.finishStartup(chaseId, startup, false);
      this.applyTerminalRemaining(chaseId, leg, resolution.remainingSize);
      return;
    }
    this.failStartup(chaseId, "Chase startup order became terminal before resting");
  }

  private activateStartup(chaseId: ChaseId, startup: ChaseStartup<M>, currentLeg: ChaseLeg): void {
    this.sessions.set(chaseId, {
      ...this.sessionBaseFromStartup(startup),
      currentLeg,
      status: "active",
    });
    this.bindLeg(currentLeg.cloid, chaseId);
    this.finishStartup(chaseId, startup, true);
  }

  private finishStartup(chaseId: ChaseId, startup: ChaseStartup<M>, shouldPublish: boolean): void {
    this.startups.delete(chaseId);
    this.retryOnNextTick.delete(chaseId);
    this.startupUnknownLegs.delete(chaseId);
    if (shouldPublish) this.publish();
    this.releaseInactiveBbo();
    startup.resolve(chaseId);
  }

  /**
   * 启动失败按写失败三分抛出（ADR-0187）：`rejected` = HL / 权威明确拒绝；`preDispatch` = 确定没落地、
   * 可放心重试；缺省 `ambiguous` = 结果不明（被中断 / 孤儿腿 / 提前终态），调用方不得引导重发。
   */
  private failStartup(
    chaseId: ChaseId,
    reason: string,
    kind: L1ActionFailureKind = "ambiguous",
    orphanCloid?: Cloid,
  ): void {
    const startup = this.startups.get(chaseId);
    if (!startup) return;
    const unknownLeg = this.startupUnknownLegs.get(chaseId);
    if (unknownLeg) {
      this.chaseByCloid.delete(unknownLeg.cloid);
      this.pendingFillsByCloid.delete(unknownLeg.cloid);
    }
    this.startups.delete(chaseId);
    this.retryOnNextTick.delete(chaseId);
    this.startupUnknownLegs.delete(chaseId);
    this.nonceByChase.delete(chaseId);
    this.nextLegIndexByChase.delete(chaseId);
    startup.reject(
      orphanCloid === undefined
        ? new L1ActionError(kind, reason)
        : new ChaseStartupUnconfirmedError(reason, orphanCloid),
    );
    for (const listener of this.failureListeners) listener({ chaseId, reason });
    this.stopClockIfIdle();
  }

  private nextLegCloid(chaseId: ChaseId, session: ChaseSessionBase<M>): Cloid {
    const nonce = this.nonceByChase.get(chaseId);
    const legIndex = this.nextLegIndexByChase.get(chaseId) ?? 0;
    if (nonce === undefined) throw new Error(`Missing Chase cloid nonce for ${chaseId}`);
    const cloid = encodeChaseCloid({
      nonce,
      startedAt: session.createdAt,
      totalSize: session.totalSize,
      szDecimals: session.market.szDecimals,
      reduceOnly: session.reduceOnly,
      legIndex,
    });
    this.nextLegIndexByChase.set(chaseId, legIndex + 1);
    return cloid;
  }

  private applyDirectFillAck(
    chaseId: ChaseId,
    result: Extract<ChaseSubmitResult, { readonly status: "filled" }>,
  ): void {
    const totalFilled = new BigNumber(result.size);
    const appliedFilled = this.appliedFilledByCloid.get(result.cloid) ?? new BigNumber(0);
    const missingSize = BigNumber.maximum(totalFilled.minus(appliedFilled), 0);
    if (missingSize.gt(0)) {
      const totalNotional = totalFilled.times(result.averagePrice);
      const actualNotional = this.actualNotionalByCloid.get(result.cloid) ?? new BigNumber(0);
      const missingNotional = BigNumber.maximum(totalNotional.minus(actualNotional), 0);
      const missingPrice = missingNotional.div(missingSize).toFixed();
      this.appliedFilledByCloid.set(result.cloid, totalFilled);
      this.applyFill(chaseId, missingSize, missingPrice, missingSize);
    }
    this.directlyFilledCloids.add(result.cloid);
  }

  private sessionBaseFromStartup(startup: ChaseStartup<M>): ChaseSessionBase<M> {
    return {
      chaseId: startup.chaseId,
      market: startup.market,
      side: startup.side,
      totalSize: startup.totalSize,
      remainingSize: startup.remainingSize,
      filledNotional: startup.filledNotional,
      reduceOnly: startup.reduceOnly,
      boundaryPrice: startup.boundaryPrice,
      createdAt: startup.createdAt,
    };
  }

  private applyTerminalRemaining(
    chaseId: ChaseId,
    leg: Omit<ChaseLeg, "oid">,
    remainingSize: string,
  ): void {
    const totalFilled = BigNumber.maximum(new BigNumber(leg.size).minus(remainingSize), 0);
    const appliedFilled = this.appliedFilledByCloid.get(leg.cloid) ?? new BigNumber(0);
    const quantityToDeduct = BigNumber.maximum(totalFilled.minus(appliedFilled), 0);
    this.appliedFilledByCloid.set(leg.cloid, BigNumber.maximum(appliedFilled, totalFilled));
    if (quantityToDeduct.isZero()) return;
    this.applyFill(chaseId, new BigNumber(0), leg.price, quantityToDeduct);
  }

  private async resolveUnknownLeg(
    chaseId: ChaseId,
    session: ChaseSession<M>,
    leg: Omit<ChaseLeg, "oid">,
  ): Promise<void> {
    if (!this.deps.unknownResolver) return;
    let resolution: ChaseUnknownResolution;
    try {
      resolution = await this.deps.unknownResolver.resolve(session.market, leg.cloid);
    } catch {
      return;
    }
    if (resolution.status === "unknown") return;
    if (resolution.status === "open") {
      this.unknownLegs.delete(chaseId);
      const latest = this.sessions.get(chaseId);
      if (!latest || latest.status !== "active") return;
      this.sessions.set(chaseId, { ...latest, currentLeg: { ...leg, oid: resolution.oid } });
      this.publish();
      return;
    }
    this.unknownLegs.delete(chaseId);
    if (resolution.status === "rejected") {
      this.stop(chaseId, resolution.reason);
      for (const listener of this.failureListeners)
        listener({ chaseId, reason: resolution.reason });
      return;
    }
    this.applyTerminalRemaining(chaseId, leg, resolution.remainingSize);
  }

  /**
   * 腿从权威 open orders 消失（非 Runner 自己撤）后的终局核实：读权威订单状态，区分「其实还在簿上」
   * （WS 帧过期的假阳性，忽略）与「确已终态」。后者即便命中的是 fill（非 cancel/modify），
   * `applyTerminalRemaining` 也会按既有账本去重补扣——区别只在于：官方语义是「腿被外部终止，
   * 会话随之终止」，不是「继续追剩余量」，故终态后仍 active（未被 `applyFill` 转成 completed）
   * 就强制 stopped，不让 Runner 下一 tick 又去挂新腿。
   */
  private async resolveExternalLegTermination(
    chaseId: ChaseId,
    session: ChaseSession<M>,
    leg: ChaseLeg,
  ): Promise<void> {
    if (!this.deps.unknownResolver) return;
    let resolution: ChaseUnknownResolution;
    try {
      resolution = await this.deps.unknownResolver.resolve(session.market, leg.cloid);
    } catch {
      return;
    }
    const latest = this.sessions.get(chaseId);
    if (!latest || latest.status !== "active" || latest.currentLeg?.cloid !== leg.cloid) return;
    if (resolution.status === "unknown" || resolution.status === "open") return;
    if (resolution.status === "terminal") {
      this.applyTerminalRemaining(chaseId, leg, resolution.remainingSize);
    }
    const afterApply = this.sessions.get(chaseId);
    if (!afterApply || afterApply.status !== "active") return;
    this.sessions.set(chaseId, {
      ...afterApply,
      currentLeg: null,
      status: "stopped",
      endedAt: this.deps.clock.now(),
    });
    this.publish();
    this.stopClockIfIdle();
    for (const listener of this.terminatedListeners) listener({ chaseId });
  }

  private stop(chaseId: ChaseId, failureReason?: string): void {
    const session = this.sessions.get(chaseId);
    if (!session || session.status !== "active") return;
    this.retryOnNextTick.delete(chaseId);
    this.unknownLegs.delete(chaseId);
    this.sessions.set(chaseId, {
      ...session,
      status: "stopped",
      endedAt: this.deps.clock.now(),
      ...(failureReason ? { failureReason } : {}),
    });
    this.publish();
    this.stopClockIfIdle();
  }

  private releaseInactiveBbo(): void {
    for (const [chaseId, release] of this.bboReleases) {
      if (this.startups.has(chaseId) || this.sessions.get(chaseId)?.status === "active") continue;
      this.bboReleases.delete(chaseId);
      release();
    }
  }

  private publish(): void {
    this.releaseInactiveBbo();
    this.snapshot = [...this.sessions.values()];
    for (const listener of this.listeners) listener();
  }
}
