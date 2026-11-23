import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import type { ApprovalDecider, ApprovalStatus, SettlementSurface } from "@sigla/approval-protocol";
import { isOneOf } from "@sigla/shared-kernel/server";

// 审批（ADR-0218 §3，spec `docs/bot/tool-architecture.md` §3）：一个实体管所有需人审的写，与模型轮次解耦。
//
//   pending ──approve──▶ approved ──executed──▶ executed
//      │                    └──────failed─────▶ failed
//      ├──deny───▶ denied
//      └──expire─▶ expired
//
// 写 tool 只建审批、立即回 `awaiting_approval`；批准后服务端执行**已存的那份意图**，结果作为回执追加进线程、不续跑模型；
// 拒绝 / 过期永不执行。状态机、过期与结算端规则是通用审批协议（`@sigla/approval-protocol`，ADR-0321）：本文件只留 bot 的种类、
// 理由码、TTL 常量与实例化后的 `Approval`；种类声明在 `approvalKindSpecs.ts`。

/**
 * bot 持有的审批种类（ADR-0321 §3），写 tool 的 `effect: { approval: K }` 取这里的值（ADR-0327 §3）：`venue_write` 资金写、
 * `persistent_change` 画像 / Routine、`computer_effect` 只留位（ADR-0216）、`external_write` 对外写（ADR-0290 §5，SIGLA-2394）。
 * 云电脑内部写（ADR-0257 §2）与桌面节点动作（授权归执行器，ADR-0274 §11）是 `unattended`，不是审批种类。
 */
export const APPROVAL_KINDS = [
  "venue_write",
  "persistent_change",
  "computer_effect",
  "external_write",
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** 写 tool 的影响：建这个种类的审批（ADR-0327 §3 `{ approval: K }`）。 */
export function approvalEffect<K extends ApprovalKind>(kind: K): { readonly approval: K } {
  return { approval: kind };
}

/** 注册表回的审批种类（开放字符串）收窄成 bot 的种类；不是 bot 的种类 → null。 */
export function asApprovalKind(kind: string | null): ApprovalKind | null {
  return isOneOf(APPROVAL_KINDS, kind) ? kind : null;
}

/**
 * 闸理由码（闭合集，确认卡据此标注「为什么要你确认」；只做加法）。
 * - `persistent_change`：画像 / Routine 恒需确认（ADR-0218 §2，不分档）；
 * - `tainted_context`：提出它的模型上下文里有 untrusted 包装内容，含前面 Run 读进来的（ADR-0220 §4，SIGLA-1834；卡上显示「读过第三方文本」）；
 * - `per_trade_confirmation`：venue 写在「每笔确认」档（SIGLA-1832）；
 * - `exceeds_order_notional` / `exceeds_daily_notional`：闸内自动档超出单笔 / 当日累计 notional 上限（策略闸，`writePolicyGate.ts`）；
 * - Routine 来源的写缺了自动写四条件之一（ADR-0218 §5，SIGLA-1835；② 档位与 ④ 污染沿用上面两条）：
 *   `delegation_inactive`（① 该 venue 没有 active 委托授权）· `routine_not_opted_in`（③ Routine 没开「允许自动下单」）·
 *   `routine_budget_exhausted`（③ Routine 自动下单预算余额不够这一笔：停自动写，转人审并推送）。
 * - `custom_endpoint`：Run 跑在自定义端点上，或拿不到模型来源（ADR-0241 §5，SIGLA-1988）：恒转人审，无视闸内自动档与 Routine 自动下单。
 * - `liquidation_distance_low`：闸内自动档下减逐仓保证金后强平距离低于平台下限（SIGLA-1838，`hl__adjust_isolated_margin`）。
 * - `model_inferred`：画像写入是模型自己推断的、不是用户亲口说的（ADR-0242 §13，SIGLA-2022；卡上写「<bot> 的推断」）。
 * - `routine_task_untrusted`：Routine 来源的写，这条 Routine 的 task 来自读过第三方文本 / 用自定义端点的对话（SIGLA-2027）：恒转人审，
 *   直到用户在表单里亲手改过 task。
 * - 对外写闸（ADR-0290 §5，SIGLA-2394）：`external_send` = 发出类，永远逐次确认；`own_write_confirmation` = 自有写、确认方式是逐次确认。
 * - 对外写闸第 4 条（自有写 `auto_own` 转人审，ADR-0292 §6，SIGLA-2395）：`own_write_daily_cap` = 该（bot, 连接）当日自动写到上限；
 *   `own_write_shared_target` = 写入目标别人可能看得到（Calendar 非主日历），按发出对待；`tainted_payload` = 污染 Run 里写入内容不惰性
 *  （含自动加载的外部资源，或有没在污染来源 / 所有者消息里原样出现过的 URL）；`tainted_run_cap` = 本 Run 污染下自动写已满上限。
 *   污染下 tool 不是追加型沿用 `tainted_context`，非 preset 模型沿用 `custom_endpoint`。
 */
export const APPROVAL_REASON_CODES = [
  "persistent_change",
  "tainted_context",
  "per_trade_confirmation",
  "exceeds_order_notional",
  "exceeds_daily_notional",
  "routine_not_opted_in",
  "delegation_inactive",
  "routine_budget_exhausted",
  "liquidation_distance_low",
  "custom_endpoint",
  "model_inferred",
  "routine_task_untrusted",
  "external_send",
  "own_write_confirmation",
  "own_write_daily_cap",
  "own_write_shared_target",
  "tainted_payload",
  "tainted_run_cap",
  // 自加 MCP 参数闸（ADR-0293 §6，SIGLA-2405）：只读 / 自有写级别的调用，本 Run 污染且参数里有没在上下文里原样出现过的 URL
  "tainted_mcp_args",
  // bot 自写 skill（ADR-0307 §8，SIGLA-2489）：本所有者滚动 24 h 自动写已满 10 次，所有者要求的写也转确认卡（不是拒绝）
  "skill_auto_write_daily_cap",
  // Telegram 来文发起的一轮交易写（ADR-0320 §8，SIG-80）：任何档位都转审批，卡只能在手机结算（venue_write 恒手机限定，ADR-0306 §7）
  "channel_entry",
  // webhook 交易闸（ADR-0305 §6，SIGLA-2445）：webhook 来件唤起的 Run，写意图与来件信号对不上（方向 / 标的 / 信号价偏离），或不是 HL
  "webhook_action_missing",
  "webhook_action_mismatch",
  "webhook_ticker_mismatch",
  "webhook_price_deviation",
  "webhook_venue_unsupported",
] as const;
export type ApprovalReasonCode = (typeof APPROVAL_REASON_CODES)[number];

/**
 * 聊天来源的持久变更审批多久过期。原范式「发新消息即收卡」去掉后卡要能留到用户回来：24 h 覆盖隔夜，过期即作废、不补执行。
 * venue 写的短 deadline 归写管线实现票。
 */
export const PERSISTENT_CHANGE_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/** 谁答的（审计「哪个 client」，ADR-0218 §8）：会话签发端，不信客户端自报。交易策略 / kill switch 等也复用它。 */
export type ApprovalClient = Exclude<SettlementSurface, "telegram">;

/**
 * 谁答的卡（人审的结算端）：会话签发端，或 Telegram 里的批准按钮（ADR-0306 §7，SIGLA-2471：只有一次性对外写能在那里批）。
 * 放行方另有 `policy`（`@sigla/approval-protocol` 的 `ApprovalDecider`）：venue 写 = 闸内自动档由策略闸放行（SIGLA-1833）；画像写入 =
 * 未污染的聊天 Run 里用户亲口说的，由 harness 判定自动保存（SIGLA-2022）。
 */
export type ApprovalAnswerer = SettlementSurface;

export interface Approval {
  readonly id: string;
  /** 提出它的 bot；策略部署来源的写没有 bot（SIGLA-2041），为 null、改记 `sourceDeploymentId`。 */
  readonly botId: string | null;
  /** 策略部署来源时发起它的 strategy 实盘部署；bot 来源为 null。与 `botId` 至少有一个。 */
  readonly sourceDeploymentId: string | null;
  readonly kind: ApprovalKind;
  /** 要执行的动作 = 提出它的写 tool 名（`propose_routine` …）；执行表按它分派。 */
  readonly action: string;
  /** 规范化意图的 SHA-256（hex）：参数变即新意图、旧审批不适用。 */
  readonly intentHash: string;
  /** 意图快照（已过 zod 规范化）：确认卡按它渲染、批准后执行的就是它。 */
  readonly intent: unknown;
  /** venue 写建审批那一刻的报价快照（确认卡展示，不进 `intentHash`）；持久变更为 null。 */
  readonly preview: unknown;
  /** 提出它的 Run（补不出 Run 时为 null）与 tool 调用。 */
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly reasonCodes: readonly ApprovalReasonCode[];
  /**
   * 建审批那一刻提出它的模型上下文里的污染来源（schema v49，ADR-0292 §1）：确认卡在污染时据此列「本次读过：…」。没污染 / 策略部署来源为空。
   */
  readonly taintSources: readonly TaintSource[];
  /**
   * 建审批那一刻的在场 skill（schema v70，ADR-0307 §6.3）：由 harness 算、模型入参碰不到；确认卡与自动执行回执列「Skills in this run」。
   * 没有 / 策略部署来源为空。不进 `intentHash`。
   */
  readonly skillsInContext: readonly SkillInContext[];
  /** 过期时刻（epoch ms）。 */
  readonly deadline: number;
  readonly status: ApprovalStatus;
  /** 执行结果（executed / failed 才有）：模型与回执卡同读这一份。 */
  readonly result: unknown;
  readonly decidedBy: ApprovalDecider | null;
  /** 结算那一刻线程的末条消息：回执挂在它之后（「追加进线程」的位置）。 */
  readonly receiptAfterMessageId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt: string | null;
}

/**
 * bot 发起的审批（持久变更、bot 线程里的卡）的 bot：只有策略部署来源的写没有 bot（SIGLA-2041），走到这里还是 null 说明调用方弄混了
 * 来源，直接抛。
 */
export function approvalBotId(approval: Pick<Approval, "id" | "botId">): string {
  if (approval.botId === null) throw new Error(`approval ${approval.id} has no bot`);
  return approval.botId;
}
