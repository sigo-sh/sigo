// 下单确认卡与回执卡的读模型（SIGLA-1832，ADR-0218 §3「确认卡由意图结构渲染，不由模型复述」）：从线程推出卡片——确认卡按
// `hl__place_order` / `hl__close_position`（SIGLA-1836，同一份 `order` 意图）即时输出里的**意图 + 报价快照**渲染，状态取该审批的回执（服务端挂在消息 metadata 上）；回执卡跟在它挂的
// 那条消息之后。意图 / 报价 / 结果是服务端写的，但从线程读回来仍按形状逐字段校验，坏形状不出卡（不猜、不复述）。
import type { UIMessage } from "ai";

import {
  awaitingApprovalIdOf,
  callKey,
  executionTargetsOf,
  getToolName,
  isToolUIPart,
  readThirdPartyTextOf,
  receiptsOn,
  skillsInContextOutputOf,
  taintSourcesOf,
  type ApprovalThreadIndex,
  type ApprovalThreadReceipt,
  type ExecutionTargetKind,
  type SkillInContext,
  type TaintSource,
} from "@sigla/agent-tooling";
import type { ApprovalStatus } from "@sigla/approval-protocol";
import { isOneOf, isRecord, safeBN } from "@sigla/shared-kernel/server";

import {
  HL_ORDER_ERROR_CODES,
  HL_ORDER_TOOLS,
  type HlOrderIntent,
  type HlOrderQuote,
  type HlOrderResult,
} from "../../../venues/hl/protocol/hlOrderProtocol";
import { webhookApprovalHeaderOf, type WebhookApprovalHeader } from "./webhookApprovalModel";

/**
 * - `pending`：等用户确认（deadline 前）；
 * - `filled` / `resting`：批准后 HL 收下了——成交 / 挂在簿上；
 * - `rejected`：批准了但没下成（HL 拒单 / 现价重跑闸不过 / 结果不明），原因在 `result`；
 * - `declined` / `expired`：用户拒绝 / 过期没答（永不执行）。
 */
export type OrderApprovalStatus =
  "pending" | "filled" | "resting" | "rejected" | "declined" | "expired";

/** 没下成时的原因码：HL 追加码 + 公共码 + 执行没走到结论（`interrupted`）。 */
export type OrderFailureCode = Extract<HlOrderResult, { ok: false }>["error"] | "interrupted";

export interface OrderOutcome {
  readonly status: Exclude<OrderApprovalStatus, "pending">;
  /** filled：成交量与均价（均价按单号回读收口的拿不到 → null）。 */
  readonly filledSize?: string;
  readonly avgPx?: string | null;
  /** rejected：原因码与 `insufficient_margin` 的可开量。 */
  readonly failure?: OrderFailureCode;
  readonly maxSize?: string;
  readonly minNotionalUsd?: string;
}

export interface OrderApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly intent: HlOrderIntent;
  /** 建审批那一刻的报价（批准时会现价重报）。 */
  readonly preview: HlOrderQuote | null;
  /** 确认截止（ISO）；闸内自动执行的没有确认环节 → null。 */
  readonly deadline: string | null;
  /** 闸内自动档由策略放行、没经人审（SIGLA-1833）：卡上不出确认按钮，标「自动下单」。 */
  readonly auto: boolean;
  /** 发起它的模型上下文读过第三方文本（闸理由码 `tainted_context`，ADR-0220 §5）：卡上标「读过第三方文本」。 */
  readonly readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：卡上列「本次读过：…」；老服务端 / 没污染为空。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 本 Run 调用过的执行端包（ADR-0260 §2 / ADR-0261 §9）：卡上逐个列「用过云电脑 / 桌面」来源行。 */
  readonly executionTargets: readonly ExecutionTargetKind[];
  /**
   * 卡上说明为何要你确认（SIGLA-1835 / SIGLA-1997）：`delegation_inactive` = Bot 交易授权没开（先去手机开，否则批了也下不成）；
   * `task_untrusted` = 这条 Routine 的 task 来自读过第三方文本的对话，用户在表单里改过 task 前一律人审（SIGLA-2027）；
   * `custom_endpoint` = 线程里有自定义端点模型的回复，每笔都要确认、自动档不生效（ADR-0241 §5）；
   * `budget_exhausted` = 该 Routine 自动下单预算用完。其余原因不单独标注（null）。
   */
  readonly confirmNotice:
    | "delegation_inactive"
    | "task_untrusted"
    | "channel_entry"
    | "custom_endpoint"
    | "budget_exhausted"
    | null;
  /** webhook 来件唤起的写（ADR-0305 §6，SIGLA-2445）：卡头「由外部来件触发」+ 信号快照与没过的校验；别的来源为 null。 */
  readonly webhook: WebhookApprovalHeader | null;
  readonly outcome: OrderOutcome | null;
  readonly status: OrderApprovalStatus;
  /** 平仓卡（`hl__close_position`，SIGLA-1836）：平掉仓位的百分数（"50" / "100"）；下单卡为 null。 */
  readonly closePercent: string | null;
  /** 平仓卡平的是哪一边（卖 = 平多、买 = 平空）；下单卡为 null。 */
  readonly closes: "long" | "short" | null;
}

export interface OrderReceiptCard {
  readonly approvalId: string;
  readonly intent: HlOrderIntent;
  readonly outcome: OrderOutcome;
  readonly closePercent: string | null;
  readonly closes: "long" | "short" | null;
}

/** 平仓比例 → 百分数（展示用的裸十进制串，壳只拼 `%`）。 */
function closePercentOf(intent: HlOrderIntent): string | null {
  return intent.closeFraction === null ? null : safeBN(intent.closeFraction).times(100).toFixed();
}

/** 平仓单的方向 = 仓位反向：卖平多、买平空。 */
function closesOf(intent: HlOrderIntent): "long" | "short" | null {
  if (intent.closeFraction === null) return null;
  return intent.side === "sell" ? "long" : "short";
}

const MARKET_TYPES = ["perp", "spot"] as const;
const SIDES = ["buy", "sell"] as const;
const ORDER_TYPES = ["market", "limit"] as const;
const TIFS = ["Gtc", "Alo", "Ioc"] as const;
const NETWORKS = ["mainnet", "testnet"] as const;
export const FAILURE_CODES: readonly OrderFailureCode[] = [
  ...HL_ORDER_ERROR_CODES,
  "invalid_input",
  "connector_rate_limited",
  "connector_unavailable",
  "internal",
  "interrupted",
];

function stringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function decodeIntent(value: unknown): HlOrderIntent | null {
  if (
    !isRecord(value) ||
    value["venue"] !== "hl" ||
    value["action"] !== "order" ||
    !isOneOf(NETWORKS, value["network"]) ||
    !isOneOf(MARKET_TYPES, value["marketType"]) ||
    !isOneOf(SIDES, value["side"]) ||
    !isOneOf(ORDER_TYPES, value["orderType"]) ||
    !isOneOf(TIFS, value["tif"]) ||
    typeof value["account"] !== "string" ||
    typeof value["coin"] !== "string" ||
    typeof value["label"] !== "string" ||
    typeof value["reduceOnly"] !== "boolean" ||
    !stringOrNull(value["size"]) ||
    !stringOrNull(value["notionalUsd"]) ||
    !stringOrNull(value["limitPx"]) ||
    !stringOrNull(value["tpTriggerPx"]) ||
    !stringOrNull(value["slTriggerPx"]) ||
    !stringOrNull(value["closeFraction"])
  )
    return null;
  return {
    venue: "hl",
    network: value["network"],
    account: value["account"],
    action: "order",
    marketType: value["marketType"],
    coin: value["coin"],
    label: value["label"],
    side: value["side"],
    size: value["size"],
    notionalUsd: value["notionalUsd"],
    orderType: value["orderType"],
    limitPx: value["limitPx"],
    tif: value["tif"],
    reduceOnly: value["reduceOnly"],
    tpTriggerPx: value["tpTriggerPx"],
    slTriggerPx: value["slTriggerPx"],
    closeFraction: value["closeFraction"],
  };
}

/** 单笔报价快照（批量下单的逐笔报价同形，SIGLA-2209 复用）。 */
export function decodeQuote(value: unknown): HlOrderQuote | null {
  if (
    !isRecord(value) ||
    typeof value["asOf"] !== "string" ||
    typeof value["markPx"] !== "string" ||
    typeof value["price"] !== "string" ||
    typeof value["size"] !== "string" ||
    typeof value["notionalUsd"] !== "string" ||
    typeof value["adverseDeviationPct"] !== "string" ||
    !(value["leverage"] === null || typeof value["leverage"] === "number") ||
    !stringOrNull(value["maxSize"]) ||
    !stringOrNull(value["tpTriggerPx"]) ||
    !stringOrNull(value["slTriggerPx"])
  )
    return null;
  return {
    asOf: value["asOf"],
    markPx: value["markPx"],
    price: value["price"],
    size: value["size"],
    notionalUsd: value["notionalUsd"],
    adverseDeviationPct: value["adverseDeviationPct"],
    leverage: value["leverage"],
    maxSize: value["maxSize"],
    tpTriggerPx: value["tpTriggerPx"],
    slTriggerPx: value["slTriggerPx"],
  };
}

/** 回执 → 结论。执行结果坏形状按「没下成」显示，不猜它成交了。 */
function outcomeOf(receipt: ApprovalThreadReceipt): OrderOutcome {
  switch (receipt.status) {
    case "denied":
      return { status: "declined" };
    case "expired":
      return { status: "expired" };
    case "executed": {
      const result = receipt.result;
      if (
        isRecord(result) &&
        result["status"] === "filled" &&
        typeof result["filledSize"] === "string"
      )
        return {
          status: "filled",
          filledSize: result["filledSize"],
          avgPx: typeof result["avgPx"] === "string" ? result["avgPx"] : null,
        };
      if (isRecord(result) && result["status"] === "resting") return { status: "resting" };
      return { status: "rejected", failure: "internal" };
    }
    case "failed": {
      const result = receipt.result;
      const failure =
        isRecord(result) && isOneOf(FAILURE_CODES, result["error"]) ? result["error"] : "internal";
      return {
        status: "rejected",
        failure,
        ...(isRecord(result) && typeof result["maxSize"] === "string"
          ? { maxSize: result["maxSize"] }
          : {}),
        ...(isRecord(result) && typeof result["minNotionalUsd"] === "string"
          ? { minNotionalUsd: result["minNotionalUsd"] }
          : {}),
      };
    }
  }
}

/**
 * 一条 bot 消息里的下单确认卡（按 tool 调用顺序）。`thread` = 整条线程的审批索引：状态取回执；同一张审批（同一意图被重复
 * 调用、服务端复用了那张）整条线程只在第一次出卡。建审批失败（闸拒 / 无委托）的调用不出卡——模型会如实转述原因。
 */
export function orderApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): OrderApprovalCard[] {
  const cards: OrderApprovalCard[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || !isOrderTool(getToolName(part))) continue;
    const approvalId = awaitingApprovalIdOf(part);
    if (approvalId === null) continue;
    if (thread.firstCall.get(approvalId) !== callKey(message.id, part.toolCallId)) continue;
    const output = part.output as Record<string, unknown>;
    const intent = decodeIntent(output["intent"]);
    if (intent === null) continue;
    const auto = output["status"] === "executed_within_policy";
    if (!auto && typeof output["deadline"] !== "string") continue;
    // 回执（驱逐后收口的）优先；闸内自动执行的结论就在 tool 输出里
    const receipt =
      thread.receipts.get(approvalId) ?? (auto ? inlineReceiptOf(approvalId, output) : undefined);
    const outcome = receipt === undefined ? null : outcomeOf(receipt);
    cards.push({
      toolCallId: part.toolCallId,
      approvalId,
      intent,
      preview: decodeQuote(output["preview"]),
      deadline: auto ? null : (output["deadline"] as string),
      auto,
      readThirdPartyText: readThirdPartyTextOf(output),
      taintSources: taintSourcesOf(output),
      skillsInContext: skillsInContextOutputOf(output),
      executionTargets: executionTargetsOf(output),
      confirmNotice: confirmNoticeOf(output),
      webhook: webhookApprovalHeaderOf(output),
      outcome,
      status: outcome?.status ?? "pending",
      closePercent: closePercentOf(intent),
      closes: closesOf(intent),
    });
  }
  return cards;
}

/** 闸内自动执行的即时输出 → 回执形状（只认已结算的 executed / failed；没结算完的等线程回执）。 */
function inlineReceiptOf(
  approvalId: string,
  output: Readonly<Record<string, unknown>>,
): ApprovalThreadReceipt | undefined {
  const status = output["approvalStatus"] as ApprovalStatus;
  if (status !== "executed" && status !== "failed") return undefined;
  return {
    approvalId,
    kind: "venue_write",
    action: HL_ORDER_TOOLS[intentToolIndex(output["intent"])],
    intent: output["intent"],
    status,
    result: output["result"],
    resolvedAt: "",
    // 闸内自动执行：策略放行
    decidedBy: "policy",
  };
}

/** 挂在这条消息之后的下单回执卡（按结算先后）；坏意图跳过。 */
export function orderReceiptCardsOf(message: UIMessage): OrderReceiptCard[] {
  return receiptsOn(message).flatMap((receipt): OrderReceiptCard[] => {
    if (!isOrderTool(receipt.action)) return [];
    const intent = decodeIntent(receipt.intent);
    return intent === null
      ? []
      : [
          {
            approvalId: receipt.approvalId,
            intent,
            outcome: outcomeOf(receipt),
            closePercent: closePercentOf(intent),
            closes: closesOf(intent),
          },
        ];
  });
}

/** 下单 / 平仓（SIGLA-1836）：同一份 `order` 意图，同一张卡（平仓的意图带 `closeFraction`）。 */
function isOrderTool(name: string): boolean {
  return (HL_ORDER_TOOLS as readonly string[]).includes(name);
}

/** 内联回执的 action 只为形状完整（卡片按意图渲染）：带 `closeFraction` 的是平仓。 */
function intentToolIndex(intent: unknown): 0 | 1 {
  return isRecord(intent) && typeof intent["closeFraction"] === "string" ? 1 : 0;
}

/**
 * 写 tool 即时输出的理由码 → 卡上「为何要你确认」。授权未开优先（它决定批了能不能下成）；Routine task 不可信其次；
 * Telegram 入口（SIG-80）排在自定义端点之前（它告诉用户只能在手机确认，比端点更具体）；自定义端点再次（聊天与 Routine 都适用，
 * 有它时预算是否用完已无关）。
 */
export function confirmNoticeOf(
  output: Record<string, unknown>,
): OrderApprovalCard["confirmNotice"] {
  const reasons = Array.isArray(output["reasonCodes"]) ? output["reasonCodes"] : [];
  if (reasons.includes("delegation_inactive")) return "delegation_inactive";
  // task 来源不可信（SIGLA-2027）：写明改过 task 就恢复自动执行
  if (reasons.includes("routine_task_untrusted")) return "task_untrusted";
  // Telegram 来文发起（ADR-0320 §8，SIG-80）：写明只能在手机确认——web / desktop 批准会回 phone_required
  if (reasons.includes("channel_entry")) return "channel_entry";
  if (reasons.includes("custom_endpoint")) return "custom_endpoint";
  if (reasons.includes("routine_budget_exhausted")) return "budget_exhausted";
  return null;
}
