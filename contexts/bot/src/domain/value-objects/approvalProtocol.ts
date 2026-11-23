import type { ExecutionTargetKind, SkillInContext, TaintSource } from "@sigla/agent-tooling";
import type { ApprovalOutcome, ApprovalProjection } from "@sigla/approval-protocol";

import type { ApprovalKind, ApprovalReasonCode } from "../entities/approval";

// 审批的线上契约（SIGLA-1831，ADR-0218 §3）。零运行时依赖：本文件经 `.` 门进两壳，只放写 tool 的即时输出、线程回执与
// HTTP 答复的形状。
//
// 范式：写 tool（目前是 propose 类）调用即建一个 `Approval`、**立即**回 `awaiting_approval`——模型照常收尾，不挂起 tool
// part。用户经 HTTP（Bearer 会话）批准后服务端执行那份已存的意图；结算（执行完 / 失败 / 拒绝 / 过期）的回执挂在结算那一刻
// 线程末条消息的 metadata 上推给客户端，模型在下一轮从历史里看到它，不自动续跑。
//
// 字段语义取通用审批投影（`ApprovalProjection`，ADR-0321 §2）按 bot 的种类 / 理由码实例化；线上键名（`approvalId` 等）沿用现状。

/** bot 的审批投影：通用投影按 bot 的种类与理由码实例化。 */
export type BotApprovalProjection = ApprovalProjection<ApprovalKind, ApprovalReasonCode>;

/** 写 tool 建审批后的即时输出：模型读 `message`，确认卡按 `intent` 结构渲染（不读模型的复述）。 */
export interface AwaitingApprovalOutput extends Pick<
  BotApprovalProjection,
  "kind" | "intent" | "preview" | "reasonCodes" | "deadline"
> {
  readonly status: "awaiting_approval";
  readonly approvalId: string;
  /** 规范化后的意图快照（批准后执行的就是它）。 */
  readonly intent: unknown;
  /** venue 写建审批那一刻的报价快照（确认卡展示）；持久变更为 null。 */
  readonly preview: unknown;
  /**
   * 本 Run 调用过的执行端包（ADR-0260 §2 / ADR-0261 §9：云电脑 / 桌面节点的输出算外部内容）：审批卡据此列来源行；
   * 不是经济参数，不进 `intentHash`。没用过为空数组。
   */
  readonly executionTargets: readonly ExecutionTargetKind[];
  /**
   * 提出它的模型上下文里的污染来源（ADR-0292 §1）：确认卡列「本次读过：…」。只出处与对方对象 id，不含正文；没污染时不带这个键。
   * 不是经济参数，不进 `intentHash`。
   */
  readonly taintSources?: readonly TaintSource[];
  /**
   * 在场 skill（ADR-0307 §6.3）：建意图时 harness 记下的 skill 版本（id + 版本 + 信任 + 来源种类，不含正文）；确认卡列「Skills in this run」，
   * 可点开看该版本只读正文。没有时不带这个键。不是经济参数，不进 `intentHash`；模型入参碰不到它。
   */
  readonly skillsInContext?: readonly SkillInContext[];
  /**
   * webhook 来件唤起的 Run 提出的 venue 写（ADR-0305 §6，SIGLA-2445）：卡头「由外部来件触发 · Routine 名 · 来件于 N 秒前」+ 信号快照，
   * 与意图对照；没过的那几条在 `reasonCodes` 的 `webhook_*`。不是经济参数，不进 `intentHash`。别的来源不带这个键。
   */
  readonly webhook?: WebhookApprovalContext;
  /** 同一意图已有一张待确认的卡：没新建，复用那张。 */
  readonly duplicate: boolean;
  readonly message: string;
}

/** webhook 审批卡的来件上下文（{@link AwaitingApprovalOutput.webhook}）。信号只带闸读的三项（`size` 闸不读）。 */
export interface WebhookApprovalContext {
  /** 建卡那一刻的 Routine 名；Routine 已删为 null。 */
  readonly routineName: string | null;
  readonly deliveryId: string;
  /** 收到来件的时刻（ISO）。 */
  readonly receivedAt: string;
  readonly signal: {
    readonly ticker?: string;
    readonly action?: "buy" | "sell" | "close";
    readonly price?: string;
  };
  /** 信号价相对 mark 的偏离（百分数，2 位）；来件没给 price 为 null。 */
  readonly deviationPct: string | null;
}

/**
 * 闸内自动档（SIGLA-1833）：策略闸放行、当场执行完的写 tool 即时输出。结果就在这里（不另挂线程回执）；卡片按 `intent` +
 * `preview` 渲染、状态取 `status` / `result`（驱逐后收口的以线程回执为准）。
 */
export interface ExecutedWithinPolicyOutput extends Pick<
  BotApprovalProjection,
  "kind" | "intent" | "preview" | "result"
> {
  readonly status: "executed_within_policy";
  readonly approvalId: string;
  /** 本 Run 调用过的执行端包（同 {@link AwaitingApprovalOutput.executionTargets}）。 */
  readonly executionTargets: readonly ExecutionTargetKind[];
  /** 在场 skill（同 {@link AwaitingApprovalOutput.skillsInContext}）：闸内自动 / Routine 自动执行的回执同样列出。 */
  readonly skillsInContext?: readonly SkillInContext[];
  /** 这一刻的审批状态：`executed` / `failed`（极少数没结算完的为 `approved`）。 */
  readonly approvalStatus: BotApprovalProjection["status"];
  readonly message: string;
}

/** 执行没走到业务结论（抛错 / 驱逐打断）时的结果；业务拒绝（画像满 / Routine 被拒）用各 tool 自己的结果形状。 */
export interface ApprovalExecutionFailure {
  readonly ok: false;
  readonly error: "internal" | "interrupted";
  readonly message: string;
}

/** 一张审批的结算回执：挂在线程消息 metadata 的 {@link APPROVAL_RECEIPTS_METADATA_KEY} 下（数组，按结算先后）。 */
export interface ApprovalReceipt extends Pick<
  BotApprovalProjection,
  "kind" | "action" | "intent" | "result" | "decidedBy"
> {
  readonly approvalId: string;
  /** 提出它的写 tool 名。 */
  readonly action: string;
  readonly status: ApprovalOutcome;
  /** executed / failed 的执行结果（tool 的结果形状或 {@link ApprovalExecutionFailure}）；拒绝 / 过期为 null。 */
  readonly result: unknown;
  readonly resolvedAt: string;
  /**
   * 谁结算的（SIGLA-2475）：两壳据此在卡上标「已在 Telegram 批准 / 拒绝」（ADR-0306 §7）；过期 / 未知（旧回执）为 null。
   */
  readonly decidedBy: BotApprovalProjection["decidedBy"];
}

export const APPROVAL_RECEIPTS_METADATA_KEY = "approvalReceipts";

/** `POST /bots/:botId/approvals/:approvalId` 的回包：答完这一刻的审批（批准即已同步执行完）。 */
export interface ApprovalView extends Pick<
  BotApprovalProjection,
  "kind" | "action" | "status" | "deadline" | "result"
> {
  readonly approvalId: string;
  readonly resolvedAt: string | null;
}

/** 卡已答过 / 已过期 / 不存在 → 409。 */
export const APPROVAL_NOT_PENDING = "APPROVAL_NOT_PENDING";
