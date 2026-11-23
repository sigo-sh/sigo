import {
  taintsContext,
  type SkillInContext,
  type TaintSource,
  type WriteIntentSource,
} from "@sigla/agent-tooling";
import {
  ApprovalLifecycle,
  isApprovalOutcome,
  type ApprovalChangedEvent,
  type ApprovalKindSpecs,
  type ApprovalExecutor as GenericApprovalExecutor,
  type ApprovalRecoverer as GenericApprovalRecoverer,
} from "@sigla/approval-protocol";

import type {
  Approval,
  ApprovalAnswerer,
  ApprovalKind,
  ApprovalReasonCode,
} from "../../domain/entities/approval";
import type { ApprovalExecutionFailure } from "../../domain/value-objects/approvalProtocol";
import type { ApprovalRepository } from "../../infrastructure/sqlite/repositories/ApprovalRepository";
import { traceApprovalSettle } from "./approvalSpan";

/** deadline 的 schedule 端口（Agents SDK `schedule`，跨驱逐准时，ADR-0218 §3）。 */
export interface ApprovalDeadlines {
  arm(approvalId: string, at: number): Promise<void>;
}

/** 执行一份已批准的意图（批准时用户改过的参数随 `edit` 来，SIGLA-1841）。`ok` = 业务上做成了（executed），否则 failed；`result` 原样进回执。 */
export type ApprovalExecutor = GenericApprovalExecutor<Approval>;

/**
 * 驱逐打断后的收口：一张卡在 approved、本实例没在执行它 ⇒ 执行时可能已经发出去了。有回读的动作（venue 写按执行账本 + cloid
 * 回读，ADR-0218 §6）交它出结论，不重跑；回 null = 交给 deadline 按 `interrupted` 收口。
 */
export type ApprovalRecoverer = GenericApprovalRecoverer<Approval>;

export interface ApprovalServiceDeps {
  readonly repository: ApprovalRepository;
  readonly deadlines: ApprovalDeadlines;
  /** 按动作（写 tool 名）分派。 */
  readonly executors: Readonly<Record<string, ApprovalExecutor>>;
  /** 按动作分派的中断回读（只有 venue 写有）。 */
  readonly recoverers?: Readonly<Record<string, ApprovalRecoverer>>;
  /**
   * 动作名不在静态表里时按名字形状找（所有者自加 MCP 的 tool 名是所有者 DO 里动态合成的 `mcp_<slug>__*`，SIGLA-2405）。
   */
  readonly dynamicExecutor?: (action: string) => ApprovalExecutor | undefined;
  readonly dynamicRecoverer?: (action: string) => ApprovalRecoverer | undefined;
  /**
   * 种类声明（ADR-0321 §3）：TTL、哪些端能批准（结算端不在其中回 `phone_required`、卡不动；拒绝不限端）、哪些动作能带修改批准（其余
   * 带修改来 = `not_pending`，不执行）。由组合根按各 context 的声明拼好给（核心只声明 `persistent_change`）。
   */
  readonly specs: ApprovalKindSpecs<ApprovalKind, WriteIntentSource>;
  /** 结算那一刻该 bot 线程的末条消息（回执挂在它之后）。 */
  readonly lastMessageId: (botId: string) => Promise<string | null>;
  /** 结算之后（回执已落库）：推给在连的客户端。 */
  readonly onResolved: (approval: Approval) => void;
  readonly now: () => Date;
}

export interface ApprovalRequest {
  /** 提出它的 bot；策略部署来源的写没有 bot（SIGLA-2041），为 null。 */
  readonly botId: string | null;
  /** 策略部署来源时发起它的部署；与 `botId` 至少有一个。 */
  readonly sourceDeploymentId?: string | null;
  readonly kind: ApprovalKind;
  readonly action: string;
  /** 已过 zod 规范化的意图。 */
  readonly intent: unknown;
  /** venue 写的报价快照（确认卡展示，不进意图哈希）。 */
  readonly preview?: unknown;
  /** 策略闸给的理由码（venue 写）；缺省按 kind 推（持久变更恒 `persistent_change`）。 */
  readonly reasonCodes?: readonly ApprovalReasonCode[];
  /** 提出它的来源：venue 写按它定 deadline（聊天与策略部署短、Routine 长）。 */
  readonly source?: WriteIntentSource;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  /**
   * 提出它的模型上下文里的污染来源（含前面 Run 读进来的，ADR-0220 §4、ADR-0292 §1；端点上下文另带 `custom_endpoint` 一条）。随审批
   * 落库，确认卡据此列来源；理由码缺省时按 {@link taintsContext} 带 `tainted_context`。
   */
  readonly taintSources: readonly TaintSource[];
  /**
   * 在场 skill（ADR-0307 §6.3）：harness 在建写意图时算出、随审批落库，确认卡与自动执行回执据此列「Skills in this run」。不进意图哈希、
   * 不改理由码（不可信项带来的污染已在 `taintSources` 里）。缺省空。
   */
  readonly skillsInContext?: readonly SkillInContext[];
  /** 对外写：清单给这个 tool 声明的更短审批时长（ADR-0290 §5）；不给按 kind 的缺省。 */
  readonly ttlMs?: number;
}

export type AnswerApprovalResult =
  | { readonly ok: true; readonly approval: Approval }
  | {
      readonly ok: false;
      readonly error: "not_found" | "not_pending" | "phone_required" | "execution_authority";
    };

/** 交易执行环境审批的投影输入（写 tool 回 `awaiting_approval` / `executed_within_policy` 时，SIG-88）。 */
export type ExecutionProjectionInput = Parameters<ApprovalRepository["saveExecutionProjection"]>[0];

/**
 * 审批用例（SIGLA-1831，ADR-0218 §3）：通用生命周期（`ApprovalLifecycle`，ADR-0321）+ bot 的种类声明表。建（意图哈希按 bot 去重）→
 * 答（批准即执行已存意图 / 拒绝）→ 到点过期；重复点按、与过期 schedule 抢跑时只有一个赢，其余回 `not_pending`。执行不续跑模型。
 * 本类只留 bot 自己的部分：理由码 / 污染、策略部署来源、回执锚点（bot 线程末条）、事后撤销。
 */
export class ApprovalService {
  private readonly deps: ApprovalServiceDeps;
  private readonly lifecycle: ApprovalLifecycle<Approval, ApprovalKind, WriteIntentSource>;

  constructor(deps: ApprovalServiceDeps) {
    this.deps = deps;
    this.lifecycle = new ApprovalLifecycle({
      repository: deps.repository,
      specs: deps.specs,
      deadlines: deps.deadlines,
      executorFor: (action) => deps.executors[action] ?? deps.dynamicExecutor?.(action),
      recovererFor: (action) => deps.recoverers?.[action] ?? deps.dynamicRecoverer?.(action),
      // 策略部署来源的写没有 bot 线程，不挂回执（SIGLA-2041）
      receiptAnchor: (approval) =>
        approval.botId === null ? Promise.resolve(null) : deps.lastMessageId(approval.botId),
      failureResult: (reason) => (reason === "internal" ? internalResult() : interruptedResult()),
      onResolved: deps.onResolved,
      now: deps.now,
    });
  }

  /**
   * 写 tool 调用 → 一张待确认的审批。同一意图已有未过期的待确认卡 → 复用它（`duplicate`），参数变了即新哈希、新审批。
   * 不按 tool 调用 id 幂等：写 tool 驱逐后不重跑（`recovery: "report"`），而 provider 的调用 id 跨轮可能重复。
   */
  request(
    input: ApprovalRequest,
  ): Promise<{ readonly approval: Approval; readonly duplicate: boolean }> {
    const { repository } = this.deps;
    // 同意图去重按 bot 算；没有 bot 的（策略部署来源）按（部署, 幂等键）认，见 `strategyWrite`
    const findPending = (intentHash: string) =>
      input.botId === null ? null : repository.findPendingByIntent(input.botId, intentHash);
    return this.lifecycle.open(
      {
        scope: input.botId,
        kind: input.kind,
        action: input.action,
        intent: input.intent,
        origin: input.source ?? "user",
        ...(input.ttlMs === undefined ? {} : { ttlCapMs: input.ttlMs }),
      },
      {
        findPending,
        create: ({ intentHash, deadline, createdAt }) => {
          const reasonCodes: ApprovalReasonCode[] = input.reasonCodes
            ? [...input.reasonCodes]
            : [
                ...(input.kind === "persistent_change" ? (["persistent_change"] as const) : []),
                ...(taintsContext(input.taintSources) ? (["tainted_context"] as const) : []),
              ];
          return repository.create({
            botId: input.botId,
            sourceDeploymentId: input.sourceDeploymentId ?? null,
            kind: input.kind,
            action: input.action,
            intentHash,
            intent: input.intent,
            preview: input.preview ?? null,
            sourceRunId: input.sourceRunId,
            sourceToolCallId: input.sourceToolCallId,
            reasonCodes,
            taintSources: input.taintSources,
            skillsInContext: input.skillsInContext ?? [],
            deadline,
            createdAt,
          });
        },
      },
    );
  }

  /**
   * 闸内自动档（SIGLA-1833，ADR-0218 §2）：策略闸 `allow` 的写意图不经人审——照样建一张审批（执行账本 / 驱逐回读 / 审计都挂在它
   * 上），当场由 `policy` 放行并执行。同一意图已有一张等人确认的卡 ⇒ 不自动执行，复用那张（`duplicate`）。结果在 tool 输出里，
   * 不另挂线程回执。调用方负责先过闸（且在该 venue 的串行队列里调，用量判定与执行之间不插队）。
   */
  async executeWithinPolicy(
    input: ApprovalRequest,
    /** 审批建好、执行之前（写管线在这里把意图 / 报价 / 闸三段审计挂到这张审批上）。 */
    onCreated?: (approval: Approval) => void,
  ): Promise<{ readonly approval: Approval; readonly duplicate: boolean }> {
    const requested = await this.request({ ...input, reasonCodes: [] });
    if (requested.duplicate) return requested;
    onCreated?.(requested.approval);
    return {
      approval: await this.lifecycle.approveByPolicy(requested.approval),
      duplicate: false,
    };
  }

  /**
   * 策略部署来源的那笔写（SIGLA-2041，spec §12 第 7 条）：按（部署, 幂等键）找，同一笔至多一张审批（`bot_approvals_strategy_write`）。
   * 没有为 null（新的一笔走 `executeWithinPolicy`）。
   */
  strategyWrite(deploymentId: string, writeKey: string): Approval | null {
    return this.deps.repository.findStrategyWrite(deploymentId, writeKey);
  }

  /**
   * strategy 重发已有的那笔：不新建、不重发。已结案原样回；卡在 approved（驱逐打断了执行）交回读收口，永不重发；还停在 pending（建好后
   * 来不及放行就被驱逐，确定没发出）接着放行执行。调用方在该 venue 的串行队列里调（同 `executeWithinPolicy`）。
   */
  resumeStrategyWrite(existing: Approval): Promise<Approval> {
    return this.lifecycle.resume(existing);
  }

  /**
   * 已执行的审批事后被撤销（SIGLA-2022 画像撤销）：执行结果换成撤销后的那份，回执挂到此刻线程末条消息之后——模型在历史里读到撤销、
   * 不再重做；闸内当场执行的本来不挂回执，撤销后也挂上。
   *
   * `amend` 拿当下的审批做那次撤销、回新的执行结果（null = 不改）。先等锚点，再同步地「重读审批 → amend → 写回」，中间没有 await：
   * 撤销的副作用与审批改写一起落，不会出现「画像已撤、审批没记」。不存在 / 不是 `executed` → 不调 `amend`，回 null。
   */
  async amendExecuted(
    approvalId: string,
    amend: (approval: Approval) => unknown,
  ): Promise<Approval | null> {
    const first = this.deps.repository.get(approvalId);
    // 策略部署来源的写没有 bot 线程，也没有可撤销的副作用（SIGLA-2041）
    if (first === null || first.status !== "executed" || first.botId === null) return null;
    const anchor = await this.deps.lastMessageId(first.botId);
    const approval = this.deps.repository.get(approvalId);
    if (approval === null || approval.status !== "executed") return null;
    const result = amend(approval);
    if (result === null) return null;
    const amended = this.deps.repository.amendExecuted(approvalId, result, anchor);
    if (amended !== null) this.deps.onResolved(amended);
    return amended;
  }

  /** 用户答卡（经会话鉴权的 HTTP，或所有者 DO 核过 Channel 身份的 Telegram 按钮）：批准即同步执行那份已存的意图。 */
  async answer(
    botId: string,
    approvalId: string,
    approved: boolean,
    /** 结算端：会话端，或 Telegram 按钮（只放行一次性对外写，分档由调用方判，ADR-0306 §7）。 */
    client: ApprovalAnswerer,
    /** 「带修改批准」：`intent` 换掉存档意图（回执按它渲染），`payload` 原样交给执行表。拒绝时不适用。 */
    edit?: { readonly intent: unknown; readonly payload: unknown },
  ): Promise<AnswerApprovalResult> {
    // `bot.approval.settle`（SIG-60）：一次答卡 = 一个关键路径 span。
    return traceApprovalSettle(() =>
      this.answerUntraced(botId, approvalId, approved, client, edit),
    );
  }

  /**
   * 写 tool 收到交易执行环境的结果后落投影（ADR-0320 §5 D2）：结算权威在执行环境，这里不建生命周期、不挂 deadline。建时已结算（闸内当场
   * 执行）的同结算后处理（不挂回执：结果在 tool 输出里）。
   */
  projectExecution(input: ExecutionProjectionInput): Approval {
    const { approval, created } = this.deps.repository.saveExecutionProjection(input);
    if (created && isApprovalOutcome(approval.status)) this.deps.onResolved(approval);
    return approval;
  }

  /**
   * 交易执行环境的一张审批变了（Queue `approval.changed` / 对账拉取，ADR-0320 §5）：按（id, version）去重、状态只前进；进结算态挂回执，
   * 之后同 bot 自己结算的卡一样推给在连的客户端。没这张投影 / 旧版本 → null。
   */
  async applyExecutionChange(
    change: Pick<ApprovalChangedEvent, "status" | "version" | "decidedBy" | "result"> & {
      readonly id: string;
    },
  ): Promise<Approval | null> {
    const { repository } = this.deps;
    const before = repository.get(change.id);
    if (before === null || before.botId === null) return null;
    const settling = isApprovalOutcome(change.status) && !isApprovalOutcome(before.status);
    // 当场执行的单被驱逐打断、事后才收口的同样挂回执（同生命周期 `expire` 的口径）
    const anchor = settling ? await this.deps.lastMessageId(before.botId) : null;
    const advanced = repository.advanceExecutionProjection(change.id, {
      status: change.status,
      version: change.version,
      decidedBy: change.decidedBy,
      result: change.result ?? null,
      receiptAnchor: anchor,
    });
    if (advanced !== null && settling) this.deps.onResolved(advanced);
    return advanced;
  }

  private async answerUntraced(
    botId: string,
    approvalId: string,
    approved: boolean,
    client: ApprovalAnswerer,
    edit?: { readonly intent: unknown; readonly payload: unknown },
  ): Promise<AnswerApprovalResult> {
    // 交易审批的结算权威在执行环境（ADR-0320 §5）：客户端改连执行环境答（SIG-89），bot 不结算它的投影
    if (this.deps.repository.authorityOf(approvalId) === "execution")
      return { ok: false, error: "execution_authority" };
    const answer = await this.lifecycle.answer(approvalId, approved, client, {
      ...(edit === undefined ? {} : { edit }),
      owns: (approval) => approval.botId === botId,
    });
    if (answer.ok) return answer;
    // 结算端不在种类声明里 = 只能在手机上批准的（资金写 / 开实盘）：bot 的线上错误码沿用 `phone_required`
    return {
      ok: false,
      error: answer.error === "surface_not_allowed" ? "phone_required" : answer.error,
    };
  }

  /**
   * 所有者 DO 起来后（驱逐 / 重启恢复）：卡在 approved、本实例没在执行的审批交给该动作的回读出结论（venue 写按 cloid 回读，
   * 不重发）；没有回读的留给 deadline 按 `interrupted` 收口。回结算了几张。
   */
  recoverInterrupted(): Promise<number> {
    return this.lifecycle.recoverInterrupted();
  }

  /**
   * deadline 到点（schedule 回调，也在答卡 / 新建时顺手调）：待确认 → expired；卡在 approved 且本实例没在执行它（驱逐
   * 打断）→ failed `interrupted`，不重跑。没到点 / 已结算 / 正在执行（执行完自己结算）→ false。
   */
  expire(approvalId: string): Promise<boolean> {
    return this.lifecycle.expire(approvalId);
  }
}

function internalResult(): ApprovalExecutionFailure {
  return {
    ok: false,
    error: "internal",
    message: "Nothing was changed: carrying it out failed unexpectedly. Suggest trying again.",
  };
}

function interruptedResult(): ApprovalExecutionFailure {
  return {
    ok: false,
    error: "interrupted",
    message:
      "Carrying it out was interrupted and was not retried; ask the user to check whether it took effect.",
  };
}
