import type { ModelSlot, RunFailureReason, RunStatus } from "@sigla/agent-tooling";

import type { RoutineRunView } from "./hostVocab";
import type { CheckError } from "./routineEnums";
import type { Trigger } from "./trigger";
import type { RoutineWebhookView } from "./webhookDelivery";

/**
 * `RoutineView.blocker`（SIGLA-1671）：现算不生效原因，不含 `disabled`（已由 `enabled` 表达）。
 * 与 `routineBlocker` 对齐；托管额度 / 熔断也是生效式阻断，一并暴露。
 */
export type RoutineViewBlocker =
  /** connector 条件引用的连接授予为关 / 已断开（ADR-0297 §6）。 */
  | "connection"
  | "credential"
  | "allowance_exhausted"
  | "routine_allowance"
  | "hosted_unavailable"
  | "owner_inactive"
  | "paused";

// apps/bot ↔ mobile 的 Routine / 模板契约（SIGLA-1660）。零运行时依赖：本文件经 `.` 门进 mobile，只放类型与字面量常量。

/** 列出本 bot 的 Routine 的只读 tool（SIGLA-2018）：`propose_routine_update` 要的 id 与现文从这里读。 */
export const LIST_ROUTINES_TOOL = "list_routines";

/** 条件检查连续失败几次起线程提示「检查暂时不可用」（SIGLA-1619）。 */
export const CHECK_UNAVAILABLE_AFTER_FAILURES = 3;

/** Routine 详情页取最近多少个 Run（SIGLA-1646）。 */
export const ROUTINE_RECENT_RUNS = 20;

/** 一条 Routine 最近一次产生的 Run（「上次执行时间与是否出错」）。 */
export interface RoutineLastRunView {
  readonly runId: string;
  readonly status: RunStatus;
  readonly failureReason: RunFailureReason | null;
  readonly startedAt: string;
}

/**
 * 「允许自动下单」的现值（ADR-0218 §5 ③，SIGLA-1835；授权住执行环境，SIG-91 起由 bot 读来渲染）：预算自 `since` 起累计，只花闸内自动执行的单；`exhausted` = 余额不足
 * HL $10 最小单，之后的写意图进 inbox 人审并推送，改预算即重新起算。
 */
export interface RoutineAutoTradeView {
  readonly budgetUsd: string;
  readonly spentUsd: string;
  readonly remainingUsd: string;
  readonly exhausted: boolean;
  readonly since: string;
}

/** `GET /bots/:botId/routines` 的一项 / 建改回执。 */
export interface RoutineView {
  readonly routineId: string;
  readonly botId: string;
  readonly name: string;
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  /** 用户开关；是否「生效」另由凭证 / 所有者状态 / 全局暂停现算，不改写此字段。 */
  readonly enabled: boolean;
  /**
   * 现算的不生效原因（SIGLA-1671）：`enabled && blocker !== null` = 用户开着但不跑。
   * `disabled` 不进此字段（已由 `enabled` 表达）；关着时恒 null。
   */
  readonly blocker: RoutineViewBlocker | null;
  /** 定时触发器的下一次（UTC ISO）；关着 / 条件触发器为 null。 */
  readonly nextFireAt: string | null;
  readonly lastRun: RoutineLastRunView | null;
  /** 上次检查 / 执行时刻（UTC ISO）；还没跑过为 null。 */
  readonly lastCheckedAt: string | null;
  /** 条件检查最近一次失败的原因码；最近一次成功即 null。 */
  readonly lastError: CheckError | null;
  /** 连续检查失败已达 `CHECK_UNAVAILABLE_AFTER_FAILURES` 次：线程提示一次「检查暂时不可用」（不推送），恢复即消失。 */
  readonly checkUnavailable: boolean;
  /** 「允许自动下单」；null = 没开（写意图一律人审）。 */
  readonly autoTrade: RoutineAutoTradeView | null;
  /**
   * 授权住的交易执行环境此刻读不到（SIG-47）：`autoTrade` 为 null 不代表没开。两壳显示「暂时读不到」并禁用开关，不按没开渲染。
   */
  readonly autoTradeUnavailable: boolean;
  /**
   * task 来自读过第三方文本（或用自定义端点）的对话（SIGLA-2027）：这条 Routine 的写意图一律人审、不闸内自动执行，直到用户在
   * 表单里亲手改过 task。两壳在详情里据此出说明。
   */
  readonly taskUntrusted: boolean;
  /**
   * 「允许使用你的电脑」（SIGLA-2259，规格 §6，ADR-0267 §2）：null = 关，否则是绑定的一台电脑的 `nodeId`。名字与「已移除」由壳按
   * 执行端列表（`useBotDesktopNodes`）现算——绑定的电脑被移除后这个字段保留原 id。
   */
  readonly desktopNodeId: string | null;
  /** webhook 触发器的地址状态（SIGLA-2439，ADR-0305 §3）：令牌只显示一次，这里只有掩码与时间。非 webhook 触发器 = null。 */
  readonly webhook: RoutineWebhookView | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `GET /bots/:botId/routines/:routineId`：Routine + 最近 20 个 Run（新到旧）。 */
export interface RoutineDetailView {
  readonly routine: RoutineView;
  readonly runs: readonly RoutineRunView[];
}

/**
 * 建 / 改 / 开启 Routine 与模板实例化被拒的原因码（HTTP 错误体 `{ error }` 取其大写）：
 * - `active_routine_limit`：开着的 Routine 已到上限（KV `quota.maxActiveRoutines`，缺省 20），先关几条；
 * - `routine_not_found`：Routine 不存在或不属于该 bot；
 * - `interval_too_short`：两次触发的间隔低于下限（每次都调 LLM 的 ≥ 15 min，确定性检查 ≥ 5 min，SIGLA-1625）；
 * - `unknown_coin`：条件里点名的币不在当次 HL meta 的主 perp DEX 里（SIGLA-1644）；
 * - `market_data_unavailable`：校验币种时读 HL meta 失败，稍后重试。
 * - `desktop_node_not_found`：要绑定的那台电脑不存在或已被移除（SIGLA-2259）；`desktopNodeId: null` 不受此限。
 * - `connection_unavailable`：connector 条件引用的连接不存在 / 不是该条件的 connector / 已断开 / 对所属 bot 授予为关（ADR-0297 §1）。
 */
export const ROUTINE_WRITE_ERRORS = [
  "active_routine_limit",
  "routine_not_found",
  "interval_too_short",
  "unknown_coin",
  "market_data_unavailable",
  "desktop_node_not_found",
  "connection_unavailable",
] as const;
export type RoutineWriteError = (typeof ROUTINE_WRITE_ERRORS)[number];

/**
 * 两份触发器语义相同（都是 `TriggerSchema` 解出的规范形，键序固定；SIGLA-2018 改 Routine 的改前改后比对）。
 * 放这里不放 `trigger.ts`：`.` 门（proposalModel）要用，`trigger.ts` 运行时带 zod v4，web 预渲染会解析到壳的 zod v3 而崩。
 */
export function sameTrigger(a: Trigger, b: Trigger): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
