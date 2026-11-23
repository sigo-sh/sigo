/**
 * 未决写尝试（Unresolved Write Attempt，ADR-0204 决策 3 / ADR-0215）——「`unknown` 永不重发」的承载者。
 *
 * 一次结果不明的写提交，在弄清是否落地前锁住同一写目标（key 由各交易 context 定义：票据 =
 * 市场 × 方向，持仓行内动作 = 该持仓）。锁住在会话层而非弹窗 state：表面卸载重开不失守。
 *
 * 账本记录的是**尝试**而非目标（ADR-0215 决策 1）：每个写目标挂一组存活尝试，非空即未决；
 * 每次登记返回 handle，结案只移除自己那一条——晚到的回读解不掉同一目标上更新的尝试，较新的
 * 结论也解不掉仍不明的较早尝试。尝试可带订单身份（cloid），供 Chase 孤儿腿按 cloid 结案、
 * outcome 显式重查读原 cloid。
 *
 * 生命周期：
 * - 按 AuthSession 实例一份（`unresolvedWriteAttemptsOf`）；网络是构建期常量，一个 session 只对应
 *   一个网络，故「切网络即作废」由 session 实例隔离承担；
 * - 按账户隔离：观察到的 master 地址换了即清空（尝试与身份一起），切回原账户也不恢复；途经无
 *   master 的态（登出 / Preparing）或同账户换 agent 不清——未决的是这个账户在 HL 上的状态；
 * - 不落盘：网络抖动一次不该把下单锁过重启，权威源始终是 HL。
 *
 * 同步纯 store，不跑异步：后台回读由 `runTrackedWrite` / `trackUnresolvedAttempt` 发起，结论经 handle 回写。
 * 不进 `TradingWriteAction`（ADR-0108：它不理解结果语义）；由各 context 的可提交裁决读它。
 */
import type { Cloid } from "@sigla/shared-kernel";

import type { SessionState } from "../domain/onboarding";
import type { AuthSession } from "./AuthSession";

type SessionSource = Pick<AuthSession, "getSnapshot" | "subscribe">;

/** 一次登记的未决尝试；`conclude` 只移除自己（已被核实 / 换账户清掉则空转）。 */
export interface UnresolvedAttemptHandle {
  readonly target: string;
  readonly cloids: ReadonlyArray<Cloid>;
  conclude(): void;
}

/** 登记时可附的订单身份；无身份（抛错路径 / 壳侧登记）的尝试只能等用户确认已核实。 */
export interface UnresolvedAttemptIdentity {
  readonly cloids?: ReadonlyArray<Cloid>;
}

/** 各交易 context application 层依赖的账本面（不依赖 class 本身）。 */
export type UnresolvedAttemptLedger = Pick<
  UnresolvedWriteAttempts,
  "register" | "resolve" | "isUnresolved" | "concludeCloid" | "latestCloid" | "latestAttempt"
>;

function masterOf(state: SessionState): string | null {
  return "masterAddress" in state ? state.masterAddress.toLowerCase() : null;
}

export class UnresolvedWriteAttempts {
  /** 写目标 → 存活尝试（登记顺序；末尾为最新）。 */
  private attempts: ReadonlyMap<string, ReadonlyArray<UnresolvedAttemptHandle>> = new Map();
  private targets: ReadonlySet<string> = new Set();
  private readonly listeners = new Set<() => void>();
  private master: string | null;

  constructor(session: SessionSource | undefined) {
    this.master = session ? masterOf(session.getSnapshot().state) : null;
    // 与 session 同寿：store 只经 WeakMap 挂在 session 上，订阅不需要释放。
    session?.subscribe(() => {
      const next = masterOf(session.getSnapshot().state);
      if (next === null || next === this.master) return;
      this.master = next;
      this.replace(new Map());
    });
  }

  /** 回执 `unknown` 时登记一次尝试；返回的 handle 只能结案自己。 */
  register = (
    target: string,
    identity: UnresolvedAttemptIdentity = {},
  ): UnresolvedAttemptHandle => {
    const attempt: UnresolvedAttemptHandle = {
      target,
      cloids: identity.cloids ?? [],
      conclude: () => {
        this.remove(target, (candidate) => candidate === attempt);
      },
    };
    const next = new Map(this.attempts);
    next.set(target, [...(this.attempts.get(target) ?? []), attempt]);
    this.replace(next);
    return attempt;
  };

  /** 用户确认「我已核实」：清掉该目标上的全部尝试。 */
  resolve = (target: string): void => {
    this.remove(target, () => true);
  };

  /** Chase 孤儿腿看守读到权威结论：结案带该 cloid 的尝试（已被更新 / 清掉则空转）。 */
  concludeCloid = (cloid: Cloid): void => {
    for (const target of this.attempts.keys()) {
      this.remove(target, (attempt) => attempt.cloids.includes(cloid));
    }
  };

  /** 该目标最新一次尝试的首个 cloid（最新尝试无身份即 undefined，不让重查误读旧 cloid）。 */
  latestCloid = (target: string): Cloid | undefined => this.attempts.get(target)?.at(-1)?.cloids[0];

  /**
   * 该目标最新一次尝试（ADR-0204 修订）：多腿票据（perps 主单 + TP/SL、Scale）的显式重查读它的全部
   * cloid，结论经它的 handle 只结案这一次——重查在途时又登记的更新尝试不受影响。
   */
  latestAttempt = (target: string): UnresolvedAttemptHandle | undefined =>
    this.attempts.get(target)?.at(-1);

  isUnresolved = (target: string): boolean => this.targets.has(target);

  /** 不可变快照：引用随变化更新，供 `useSyncExternalStore`。 */
  getSnapshot = (): ReadonlySet<string> => this.targets;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private remove(target: string, match: (attempt: UnresolvedAttemptHandle) => boolean): void {
    const list = this.attempts.get(target);
    if (list === undefined) return;
    const kept = list.filter((attempt) => !match(attempt));
    if (kept.length === list.length) return;
    const next = new Map(this.attempts);
    if (kept.length === 0) next.delete(target);
    else next.set(target, kept);
    this.replace(next);
  }

  /** 尝试表总是替换；写目标集只在键变化时换引用并通知（快照语义不变）。 */
  private replace(next: ReadonlyMap<string, ReadonlyArray<UnresolvedAttemptHandle>>): void {
    if (next.size === 0 && this.attempts.size === 0) return;
    this.attempts = next;
    const keysChanged =
      next.size !== this.targets.size || [...next.keys()].some((key) => !this.targets.has(key));
    if (!keysChanged) return;
    this.targets = new Set(next.keys());
    for (const listener of this.listeners) listener();
  }
}

const bySession = new WeakMap<SessionSource, UnresolvedWriteAttempts>();

/** 同一 session 恒取同一份锁。 */
export function unresolvedWriteAttemptsOf(session: SessionSource): UnresolvedWriteAttempts {
  let attempts = bySession.get(session);
  if (attempts === undefined) {
    attempts = new UnresolvedWriteAttempts(session);
    bySession.set(session, attempts);
  }
  return attempts;
}
