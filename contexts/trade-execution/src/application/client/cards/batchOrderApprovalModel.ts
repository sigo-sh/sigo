// 批量下单表格确认卡与回执卡的读模型（SIGLA-2209，ADR-0260 §3 / docs/bot/computer.md §9.4）：从线程推出卡片——确认卡按
// `hl__place_orders` 即时输出里的**意图 + 逐笔报价快照**渲染（逐笔 + 合计 notional，整批批准 / 拒绝），状态取该审批的回执；回执逐笔
//（挂上 / 成交 / 被拒 + 原因 / 未知）。意图 / 报价 / 结果是服务端写的，从线程读回来仍按形状逐字段校验，坏形状不出卡（不猜、不复述）。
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
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import type { HlOrderQuote } from "../../../venues/hl/protocol/hlOrderProtocol";
import {
  HL_PLACE_ORDERS_TOOL,
  type HlOrdersIntent,
  type HlOrdersLeg,
} from "../../../venues/hl/protocol/hlOrdersProtocol";
import {
  confirmNoticeOf,
  decodeQuote,
  FAILURE_CODES,
  type OrderApprovalCard,
  type OrderFailureCode,
} from "./orderApprovalModel";
import { webhookApprovalHeaderOf, type WebhookApprovalHeader } from "./webhookApprovalModel";

/** 一笔的结论：挂上 / 成交 / 被拒（带原因）/ 未知（发出了但没拿到结论，先查 Orders 再重试）。 */
export type BatchOrderLegStatus = "resting" | "filled" | "rejected" | "unknown";

export interface BatchOrderLegOutcome {
  readonly status: BatchOrderLegStatus;
  /** filled：成交量与均价（均价按单号回读收口的拿不到 → null）。 */
  readonly filledSize?: string;
  readonly avgPx?: string | null;
  /** rejected：原因码与 `insufficient_margin` 的可开量 / `below_min_notional` 的下限。 */
  readonly failure?: OrderFailureCode;
  readonly maxSize?: string;
  readonly minNotionalUsd?: string;
}

/** 表格的一行：这一笔的意图、报价（回执里的执行报价优先，否则建审批时的）、结论（待确认 / 没发出为 null）。 */
export interface BatchOrderRow {
  readonly leg: HlOrdersLeg;
  /** 数量的单位：perp = 币名，spot = 交易对的基础币（`BASE/USDC` 的 BASE）。 */
  readonly baseCoin: string;
  readonly quote: HlOrderQuote | null;
  readonly outcome: BatchOrderLegOutcome | null;
}

/**
 * - `pending`：等用户确认；
 * - `sent`：批准后整批发出了，各笔结论见行（可能部分成功）；
 * - `failed`：批准了但整批没发（重报 / 重跑闸不过、授权不在、没发出去），原因在 `failure`；
 * - `declined` / `expired`：用户拒绝 / 过期没答（永不执行）。
 */
export type BatchOrderStatus = "pending" | "sent" | "failed" | "declined" | "expired";

/** 发出后的计数（回执标题「N orders sent · X went through · Y rejected · Z unknown」）。 */
export interface BatchOrderTally {
  readonly sent: number;
  readonly placed: number;
  readonly rejected: number;
  readonly unknown: number;
}

interface BatchOrderView {
  readonly approvalId: string;
  readonly intent: HlOrdersIntent;
  readonly rows: readonly BatchOrderRow[];
  /** 合计 notional（USD，服务端算好的快照）；读不到报价为 null。 */
  readonly totalNotionalUsd: string | null;
  readonly status: BatchOrderStatus;
  /** `failed`：整批没发的原因。 */
  readonly failure: OrderFailureCode | null;
  /** `sent`：逐笔计数。 */
  readonly tally: BatchOrderTally | null;
}

export interface BatchOrderApprovalCard extends BatchOrderView {
  readonly toolCallId: string;
  /** 确认截止（ISO）；闸内自动执行的没有确认环节 → null。 */
  readonly deadline: string | null;
  /** 闸内自动档由策略放行、没经人审：卡上不出确认按钮。 */
  readonly auto: boolean;
  readonly readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：卡上列「本次读过：…」；老服务端 / 没污染为空。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 本 Run 调用过的执行端包（ADR-0260 §2 / ADR-0261 §9）：卡上逐个列「用过云电脑 / 桌面」来源行。 */
  readonly executionTargets: readonly ExecutionTargetKind[];
  readonly confirmNotice: OrderApprovalCard["confirmNotice"];
  /** webhook 来件唤起的写（ADR-0305 §6，SIGLA-2445）：卡头「由外部来件触发」+ 信号快照与没过的校验；别的来源为 null。 */
  readonly webhook: WebhookApprovalHeader | null;
}

export type BatchOrderReceiptCard = BatchOrderView & {
  readonly status: Exclude<BatchOrderStatus, "pending">;
};

const SIDES = ["buy", "sell"] as const;
const ORDER_TYPES = ["market", "limit"] as const;
const TIFS = ["Gtc", "Alo", "Ioc"] as const;
const NETWORKS = ["mainnet", "testnet"] as const;
const MARKET_TYPES = ["perp", "spot"] as const;

function stringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function decodeLeg(value: unknown): HlOrdersLeg | null {
  if (
    !isRecord(value) ||
    typeof value["coin"] !== "string" ||
    typeof value["label"] !== "string" ||
    !isOneOf(SIDES, value["side"]) ||
    !stringOrNull(value["size"]) ||
    !stringOrNull(value["notionalUsd"]) ||
    !isOneOf(ORDER_TYPES, value["orderType"]) ||
    !stringOrNull(value["limitPx"]) ||
    !isOneOf(TIFS, value["tif"]) ||
    typeof value["reduceOnly"] !== "boolean"
  )
    return null;
  return {
    coin: value["coin"],
    label: value["label"],
    side: value["side"],
    size: value["size"],
    notionalUsd: value["notionalUsd"],
    orderType: value["orderType"],
    limitPx: value["limitPx"],
    tif: value["tif"],
    reduceOnly: value["reduceOnly"],
  };
}

function decodeIntent(value: unknown): HlOrdersIntent | null {
  if (
    !isRecord(value) ||
    value["venue"] !== "hl" ||
    value["action"] !== "order" ||
    !isOneOf(NETWORKS, value["network"]) ||
    !isOneOf(MARKET_TYPES, value["marketType"]) ||
    typeof value["account"] !== "string" ||
    !Array.isArray(value["orders"]) ||
    value["orders"].length === 0
  )
    return null;
  const orders = (value["orders"] as unknown[]).map(decodeLeg);
  if (orders.some((leg) => leg === null)) return null;
  return {
    venue: "hl",
    network: value["network"],
    account: value["account"],
    action: "order",
    marketType: value["marketType"],
    orders: orders as HlOrdersLeg[],
  };
}

/** 整批报价快照 → 逐笔报价（与意图同序，笔数对不上 / 坏形状即 null）+ 合计。 */
function decodeBatchQuote(
  value: unknown,
  legs: number,
): { readonly orders: readonly HlOrderQuote[]; readonly totalNotionalUsd: string } | null {
  if (
    !isRecord(value) ||
    typeof value["totalNotionalUsd"] !== "string" ||
    !Array.isArray(value["orders"]) ||
    value["orders"].length !== legs
  )
    return null;
  const orders = (value["orders"] as unknown[]).map(decodeQuote);
  if (orders.some((quote) => quote === null)) return null;
  return { orders: orders as HlOrderQuote[], totalNotionalUsd: value["totalNotionalUsd"] };
}

/** 一笔的执行结果（单笔下单的 `HlOrderResult` 形状）→ 结论。坏形状按「被拒（internal）」显示，不猜它成交了。 */
function legOutcomeOf(result: unknown): BatchOrderLegOutcome {
  if (!isRecord(result)) return { status: "rejected", failure: "internal" };
  if (
    result["ok"] === true &&
    result["status"] === "filled" &&
    typeof result["filledSize"] === "string"
  )
    return {
      status: "filled",
      filledSize: result["filledSize"],
      avgPx: typeof result["avgPx"] === "string" ? result["avgPx"] : null,
    };
  if (result["ok"] === true && result["status"] === "resting") return { status: "resting" };
  const failure = isOneOf(FAILURE_CODES, result["error"]) ? result["error"] : "internal";
  if (failure === "submission_unresolved") return { status: "unknown" };
  return {
    status: "rejected",
    failure,
    ...(typeof result["maxSize"] === "string" ? { maxSize: result["maxSize"] } : {}),
    ...(typeof result["minNotionalUsd"] === "string"
      ? { minNotionalUsd: result["minNotionalUsd"] }
      : {}),
  };
}

/** 数量单位：spot 交易对取基础币（`BASE/USDC` → BASE），perp 即币名。 */
function baseCoinOf(intent: HlOrdersIntent, leg: HlOrdersLeg): string {
  return intent.marketType === "spot" ? (leg.label.split("/")[0] ?? leg.label) : leg.label;
}

function tallyOf(outcomes: readonly BatchOrderLegOutcome[]): BatchOrderTally {
  const count = (statuses: readonly BatchOrderLegStatus[]) =>
    outcomes.filter((outcome) => statuses.includes(outcome.status)).length;
  return {
    sent: outcomes.length,
    placed: count(["resting", "filled"]),
    rejected: count(["rejected"]),
    unknown: count(["unknown"]),
  };
}

/** 意图 + 建审批时的报价 + 回执 → 表格视图。回执里有逐笔结论的按「已发出」显示，整批没发的按「失败」显示。 */
function viewOf(
  approvalId: string,
  intent: HlOrdersIntent,
  preview: unknown,
  receipt: ApprovalThreadReceipt | undefined,
): BatchOrderView {
  const legs = intent.orders.length;
  const previewQuote = decodeBatchQuote(preview, legs);
  const base = (rows: readonly BatchOrderRow[], totalNotionalUsd: string | null) => ({
    approvalId,
    intent,
    rows,
    totalNotionalUsd,
  });
  const pendingRows = intent.orders.map((leg, index): BatchOrderRow => ({
    leg,
    baseCoin: baseCoinOf(intent, leg),
    quote: previewQuote?.orders[index] ?? null,
    outcome: null,
  }));
  if (receipt === undefined)
    return {
      ...base(pendingRows, previewQuote?.totalNotionalUsd ?? null),
      status: "pending",
      failure: null,
      tally: null,
    };
  if (receipt.status === "denied" || receipt.status === "expired")
    return {
      ...base(pendingRows, previewQuote?.totalNotionalUsd ?? null),
      status: receipt.status === "denied" ? "declined" : "expired",
      failure: null,
      tally: null,
    };
  const result = isRecord(receipt.result) ? receipt.result : {};
  const executedQuote = decodeBatchQuote(result["quote"], legs) ?? previewQuote;
  const total = executedQuote?.totalNotionalUsd ?? null;
  const orders = Array.isArray(result["orders"]) ? (result["orders"] as unknown[]) : null;
  if (orders !== null && orders.length === legs) {
    const outcomes = orders.map(legOutcomeOf);
    const rows = intent.orders.map((leg, index): BatchOrderRow => ({
      leg,
      baseCoin: baseCoinOf(intent, leg),
      quote:
        (isRecord(orders[index]) ? decodeQuote(orders[index]["quote"]) : null) ??
        executedQuote?.orders[index] ??
        null,
      outcome: outcomes[index]!,
    }));
    return { ...base(rows, total), status: "sent", failure: null, tally: tallyOf(outcomes) };
  }
  // 整批没发（或执行没走到结论）：原因码取整批的
  const failure =
    receipt.status === "executed"
      ? "internal"
      : isOneOf(FAILURE_CODES, result["error"])
        ? result["error"]
        : "internal";
  return { ...base(pendingRows, total), status: "failed", failure, tally: null };
}

/**
 * 一条 bot 消息里的批量下单确认卡（按 tool 调用顺序）。同一张审批整条线程只在第一次出卡；建审批失败的调用不出卡（模型会如实转述）。
 */
export function batchOrderApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): BatchOrderApprovalCard[] {
  const cards: BatchOrderApprovalCard[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || getToolName(part) !== HL_PLACE_ORDERS_TOOL) continue;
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
    cards.push({
      ...viewOf(approvalId, intent, output["preview"], receipt),
      toolCallId: part.toolCallId,
      deadline: auto ? null : (output["deadline"] as string),
      auto,
      readThirdPartyText: readThirdPartyTextOf(output),
      taintSources: taintSourcesOf(output),
      skillsInContext: skillsInContextOutputOf(output),
      executionTargets: executionTargetsOf(output),
      confirmNotice: confirmNoticeOf(output),
      webhook: webhookApprovalHeaderOf(output),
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
    action: HL_PLACE_ORDERS_TOOL,
    intent: output["intent"],
    status,
    result: output["result"],
    resolvedAt: "",
    // 闸内自动执行：策略放行
    decidedBy: "policy",
  };
}

/** 挂在这条消息之后的批量下单回执卡（按结算先后）；坏意图跳过。回执不带建审批时的报价，行报价取执行结果里的。 */
export function batchOrderReceiptCardsOf(message: UIMessage): BatchOrderReceiptCard[] {
  return receiptsOn(message).flatMap((receipt): BatchOrderReceiptCard[] => {
    if (receipt.action !== HL_PLACE_ORDERS_TOOL) return [];
    const intent = decodeIntent(receipt.intent);
    if (intent === null) return [];
    const view = viewOf(receipt.approvalId, intent, null, receipt);
    return view.status === "pending" ? [] : [{ ...view, status: view.status }];
  });
}
