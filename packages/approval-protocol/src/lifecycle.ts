import { intentHashOf } from "./intent";
import {
  isEditable,
  settleOnOf,
  type ApprovalDecider,
  type ApprovalKindSpecs,
  type SettlementSurface,
} from "./settlement";
import type { ApprovalOutcome, ApprovalStatus } from "./status";
import { nextApproval } from "./transitions";

// 审批生命周期的编排（ADR-0321 §2，由 bot `ApprovalService` 的 kind 无关部分提出）：建（意图哈希去重）→ 答（批准即执行已存意图 /
// 拒绝）→ 到点过期 → 驱逐后收口。批准 / 拒绝 / 过期都是同一张审批的乐观并发迁移：重复点按、与过期 schedule 抢跑时只有一个赢。
// 执行什么、回读什么、TTL 与结算端都从持有方注入的种类声明与执行表来。

/** 生命周期只读的几项；持有方的审批实体是它的超集。 */
export interface ApprovalRecord<K extends string = string> {
  readonly id: string;
  readonly kind: K;
  /** 要执行的动作（持有方的执行表按它分派）。 */
  readonly action: string;
  readonly status: ApprovalStatus;
  /** 过期时刻（epoch ms）。 */
  readonly deadline: number;
}

/** 一次状态迁移要一起落的字段。 */
export interface ApprovalTransition {
  readonly status: ApprovalStatus;
  readonly result?: unknown;
  readonly decidedBy?: ApprovalDecider;
  /** 带修改批准：存档的意图换成实际执行的那份，回执据此渲染。 */
  readonly intent?: unknown;
  /** 进结算态（有回执）时给：回执挂在它之后；不挂为 null。 */
  readonly receiptAnchor?: string | null;
}

/** 仓储只存取：`transition` 以读到的状态为条件改写（乐观并发），没改到回 null。 */
export interface ApprovalRepositoryPort<A extends ApprovalRecord> {
  get(id: string): A | null;
  /** 卡在 approved 的审批（驱逐后收口用）。 */
  listApproved(): readonly A[];
  transition(id: string, expected: ApprovalStatus, next: ApprovalTransition): A | null;
}

/** 执行 / 回读的结论：`ok` = 业务上做成了（executed），否则 failed；`result` 原样进回执。 */
export interface ApprovalExecution {
  readonly ok: boolean;
  readonly result: unknown;
}

/** 执行一份已批准的意图；`edit` = 批准时用户改过的参数（没改 = undefined，执行已存意图）。 */
export type ApprovalExecutor<A> = (approval: A, edit?: unknown) => Promise<ApprovalExecution>;

/**
 * 驱逐打断后的收口：一张卡在 approved、本实例没在执行它 ⇒ 执行时可能已经发出去了。有回读的动作交它出结论，不重跑；回 null = 交给
 * deadline 按 `interrupted` 收口。
 */
export type ApprovalRecoverer<A> = (approval: A) => Promise<ApprovalExecution | null>;

/** 执行没走到业务结论时的原因：执行抛错 / 没有执行表（`internal`），驱逐打断后回读不出（`interrupted`）。 */
export type ApprovalFailureReason = "internal" | "interrupted";

export interface ApprovalLifecycleDeps<A extends ApprovalRecord<K>, K extends string, O> {
  readonly repository: ApprovalRepositoryPort<A>;
  readonly specs: ApprovalKindSpecs<K, O>;
  /** deadline 的 schedule 端口（跨驱逐准时）。 */
  readonly deadlines: { arm(approvalId: string, at: number): Promise<void> };
  readonly executorFor: (action: string) => ApprovalExecutor<A> | undefined;
  readonly recovererFor: (action: string) => ApprovalRecoverer<A> | undefined;
  /** 结算那一刻回执挂在哪（持有方的线程末条消息）；没有线程为 null。 */
  readonly receiptAnchor: (approval: A) => Promise<string | null>;
  /** 执行没走到业务结论时记进回执的结果（持有方的形状与文案）。 */
  readonly failureResult: (reason: ApprovalFailureReason) => unknown;
  /** 结算之后（回执已落库）。 */
  readonly onResolved: (approval: A) => void;
  readonly now: () => Date;
}

export interface OpenApprovalInput<K extends string, O> {
  /** 去重作用域（进意图哈希）：bot 侧填 botId。 */
  readonly scope: string | null;
  readonly kind: K;
  readonly action: string;
  /** 已规范化的意图。 */
  readonly intent: unknown;
  /** 来源：按种类声明定审批时长。 */
  readonly origin: O;
  /** 比种类时长更短的上限（如清单给单个 tool 声明的时长）。 */
  readonly ttlCapMs?: number;
}

/** 建审批时持有方的存取：同意图未结算的卡、落一张新卡。 */
export interface OpenApprovalStore<A> {
  findPending(intentHash: string): A | null;
  create(draft: {
    readonly intentHash: string;
    readonly deadline: number;
    /** 与 deadline 同源的建立时刻：deadline − createdAt 恰为审批时长。 */
    readonly createdAt: Date;
  }): A;
}

export type AnswerError = "not_found" | "not_pending" | "surface_not_allowed";

export type AnswerResult<A> =
  { readonly ok: true; readonly approval: A } | { readonly ok: false; readonly error: AnswerError };

export class ApprovalLifecycle<
  A extends ApprovalRecord<K>,
  K extends string = string,
  O = unknown,
> {
  private readonly deps: ApprovalLifecycleDeps<A, K, O>;
  /** 本实例正在执行的审批：执行中途 deadline 到点不算「被打断」（驱逐打断的才没有这条内存记录）。 */
  private readonly executing = new Set<string>();

  constructor(deps: ApprovalLifecycleDeps<A, K, O>) {
    this.deps = deps;
  }

  /** 该审批此刻能在哪些端批准；种类没声明 = 哪都不行。 */
  settleOn(approval: Pick<A, "kind" | "action">): readonly SettlementSurface[] {
    const spec = this.deps.specs[approval.kind];
    return spec === undefined ? [] : settleOnOf(spec, approval.action);
  }

  /**
   * 建一张待确认的审批。同一意图已有未过期的待确认卡 → 复用它（`duplicate`）；到点了但 schedule 还没跑到的先收掉再建。种类没声明 → 抛。
   */
  async open(
    input: OpenApprovalInput<K, O>,
    store: OpenApprovalStore<A>,
  ): Promise<{ readonly approval: A; readonly duplicate: boolean }> {
    const spec = this.deps.specs[input.kind];
    if (spec === undefined) throw new Error(`no approval deadline for kind "${input.kind}"`);
    const kindTtl = spec.ttlMs(input.origin);
    const ttl = input.ttlCapMs === undefined ? kindTtl : Math.min(kindTtl, input.ttlCapMs);
    const intentHash = await intentHashOf(input);
    const pending = store.findPending(intentHash);
    if (pending !== null) {
      // 唯一索引只容一张 pending：到点未收的先收掉
      if (!(await this.expire(pending.id))) return { approval: pending, duplicate: true };
    }
    // 只取一次时：createdAt 与 deadline 同源（负载下两次取时会差出毫秒）
    const now = this.deps.now();
    let approval: A;
    try {
      approval = store.create({ intentHash, deadline: now.getTime() + ttl, createdAt: now });
    } catch (error) {
      // 同一步里并发建了两次同一意图：先建的那张占了唯一索引，这次复用它
      const raced = store.findPending(intentHash);
      if (raced === null) throw error;
      return { approval: raced, duplicate: true };
    }
    await this.deps.deadlines.arm(approval.id, approval.deadline);
    return { approval, duplicate: false };
  }

  /** 由 `policy` 放行一张待确认的审批并当场执行、结算（结果在调用方的返回里，不挂回执锚点）。 */
  async approveByPolicy(approval: A): Promise<A> {
    const { repository } = this.deps;
    const claimed = repository.transition(approval.id, "pending", {
      status: "approved",
      decidedBy: "policy",
    });
    if (claimed === null) return repository.get(approval.id)!;
    this.executing.add(claimed.id);
    try {
      const outcome = await this.execute(claimed);
      const settled = await this.settle(claimed, outcome.ok ? "executed" : "failed", {
        result: outcome.result,
        anchored: false,
      });
      return settled ?? repository.get(claimed.id) ?? claimed;
    } finally {
      this.executing.delete(claimed.id);
    }
  }

  /**
   * 重发已有的那张（不新建、不重发）：已结案原样回；卡在 approved（驱逐打断了执行）交回读收口，永不重发；还停在 pending（建好后来不及
   * 放行就被驱逐，确定没发出）接着由 `policy` 放行执行。
   */
  async resume(existing: A): Promise<A> {
    if (existing.status === "pending") return this.approveByPolicy(existing);
    if (existing.status !== "approved" || this.executing.has(existing.id)) return existing;
    const recovered = await this.recover(existing);
    if (recovered === null) return existing;
    const settled = await this.settle(existing, recovered.ok ? "executed" : "failed", {
      result: recovered.result,
      anchored: false,
    });
    return settled ?? this.deps.repository.get(existing.id) ?? existing;
  }

  /**
   * 人答卡：批准即同步执行那份已存的意图。结算端不在该种类 / 动作的 `settleOn` 里 → `surface_not_allowed`、卡不动（判在「还待确认」
   * 之后；拒绝不限端）。`owns` 不认这张卡 → `not_found`。
   */
  async answer(
    approvalId: string,
    approved: boolean,
    surface: SettlementSurface,
    options: {
      /** 「带修改批准」：`intent` 换掉存档意图（回执按它渲染），`payload` 原样交给执行表。拒绝时不适用。 */
      readonly edit?: { readonly intent: unknown; readonly payload: unknown };
      readonly owns?: (approval: A) => boolean;
    } = {},
  ): Promise<AnswerResult<A>> {
    const { repository } = this.deps;
    const { edit, owns } = options;
    const approval = repository.get(approvalId);
    if (approval === null || (owns !== undefined && !owns(approval)))
      return { ok: false, error: "not_found" };
    const spec = this.deps.specs[approval.kind];
    if (edit !== undefined && (spec === undefined || !isEditable(spec, approval.action)))
      return { ok: false, error: "not_pending" };
    const nowMs = this.deps.now().getTime();
    const next = nextApproval(approval, approved ? { type: "approve", nowMs } : { type: "deny" });
    if (next === null) {
      // 过了 deadline、schedule 还没跑到：顺手收掉，卡上立刻显示过期
      await this.expire(approvalId);
      return { ok: false, error: "not_pending" };
    }
    if (next === "denied") {
      const denied = await this.settle(approval, "denied", { decidedBy: surface });
      return denied === null ? { ok: false, error: "not_pending" } : { ok: true, approval: denied };
    }
    if (!this.settleOn(approval).includes(surface))
      return { ok: false, error: "surface_not_allowed" };
    const claimed = repository.transition(approvalId, "pending", {
      status: next,
      decidedBy: surface,
      ...(edit === undefined ? {} : { intent: edit.intent }),
    });
    if (claimed === null) return { ok: false, error: "not_pending" };
    this.executing.add(approvalId);
    try {
      const outcome = await this.execute(claimed, edit?.payload);
      const settled = await this.settle(claimed, outcome.ok ? "executed" : "failed", {
        result: outcome.result,
      });
      return { ok: true, approval: settled ?? repository.get(approvalId) ?? claimed };
    } finally {
      this.executing.delete(approvalId);
    }
  }

  /**
   * 实例起来后（驱逐 / 重启恢复）：卡在 approved、本实例没在执行的审批交给该动作的回读出结论（不重发）；没有回读的留给 deadline 按
   * `interrupted` 收口。回结算了几张。
   */
  async recoverInterrupted(): Promise<number> {
    let settled = 0;
    for (const approval of this.deps.repository.listApproved()) {
      if (this.executing.has(approval.id)) continue;
      const outcome = await this.recover(approval);
      if (outcome === null) continue;
      const done = await this.settle(approval, outcome.ok ? "executed" : "failed", {
        result: outcome.result,
      });
      if (done !== null) settled += 1;
    }
    return settled;
  }

  /**
   * deadline 到点（schedule 回调，也在答卡 / 新建时顺手调）：待确认 → expired；卡在 approved 且本实例没在执行它（驱逐打断）→ 有回读的
   * 按回读结论、回读不出按 `interrupted` 收成 failed，不重跑。没到点 / 已结算 / 正在执行（执行完自己结算）→ false。
   */
  async expire(approvalId: string): Promise<boolean> {
    const approval = this.deps.repository.get(approvalId);
    if (approval === null || this.executing.has(approvalId)) return false;
    const next = nextApproval(approval, { type: "expire", nowMs: this.deps.now().getTime() });
    if (next === null) return false;
    if (next === "expired") return (await this.settle(approval, "expired", {})) !== null;
    const recovered = await this.recover(approval);
    const settled =
      recovered === null
        ? await this.settle(approval, "failed", { result: this.deps.failureResult("interrupted") })
        : await this.settle(approval, recovered.ok ? "executed" : "failed", {
            result: recovered.result,
          });
    return settled !== null;
  }

  private async recover(approval: A): Promise<ApprovalExecution | null> {
    const recoverer = this.deps.recovererFor(approval.action);
    if (recoverer === undefined) return null;
    try {
      return await recoverer(approval);
    } catch {
      return null;
    }
  }

  private async execute(approval: A, edit?: unknown): Promise<ApprovalExecution> {
    const executor = this.deps.executorFor(approval.action);
    if (executor === undefined) return { ok: false, result: this.deps.failureResult("internal") };
    try {
      return await executor(approval, edit);
    } catch {
      return { ok: false, result: this.deps.failureResult("internal") };
    }
  }

  private async settle(
    approval: A,
    status: ApprovalOutcome,
    extra: {
      readonly result?: unknown;
      readonly decidedBy?: ApprovalDecider;
      /** false = 不挂回执锚点：当场放行执行的结果就在调用方的返回里（驱逐后收口的照常挂）。 */
      readonly anchored?: boolean;
    },
  ): Promise<A | null> {
    const { anchored = true, ...fields } = extra;
    const anchor = anchored ? await this.deps.receiptAnchor(approval) : null;
    const settled = this.deps.repository.transition(approval.id, approval.status, {
      status,
      ...fields,
      receiptAnchor: anchor,
    });
    if (settled !== null) this.deps.onResolved(settled);
    return settled;
  }
}
