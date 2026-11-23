// 撤单确认卡与回执卡的读模型（SIGLA-1836，ADR-0218 §3「确认卡由意图结构渲染，不由模型复述」）：确认卡按 `hl__cancel_orders`
// 即时输出里的**意图（oid / twapId 快照）+ 预览行**渲染，状态取该审批的回执；结论逐笔列（撤掉 / 撤前部分成交 / 已成交 /
// 已撤 …）。从线程读回来的形状逐字段校验，坏形状不出卡。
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
  HL_CANCEL_ORDERS_TOOL,
  HL_CANCEL_TARGET_STATUSES,
  type HlCancelErrorCode,
  type HlCancelIntent,
  type HlCancelPreview,
  type HlCancelRow,
  type HlCancelTarget,
  type HlCancelTargetOutcome,
} from "../../../venues/hl/protocol/hlCancelProtocol";
import { HL_ORDER_ERROR_CODES } from "../../../venues/hl/protocol/hlOrderProtocol";
import { confirmNoticeOf, type OrderApprovalCard } from "./orderApprovalModel";
import { webhookApprovalHeaderOf, type WebhookApprovalHeader } from "./webhookApprovalModel";

/**
 * - `pending`：等用户确认；
 * - `done`：HL 受理了撤单（每笔结论看 `outcome.targets`）；
 * - `rejected`：批准了但没撤成（HL 拒 / 重跑闸不过 / 结果不明），原因在 `outcome.failure`；
 * - `declined` / `expired`：用户拒绝 / 过期没答。
 */
export type CancelApprovalStatus = "pending" | "done" | "rejected" | "declined" | "expired";

export type CancelFailureCode = HlCancelErrorCode | "interrupted";

export interface CancelOutcome {
  readonly status: Exclude<CancelApprovalStatus, "pending">;
  readonly failure?: CancelFailureCode;
  /** 每笔结论（与意图 `targets` 对应；坏形状的项跳过）。 */
  readonly targets: readonly HlCancelTargetOutcome[];
}

/**
 * 卡上一行：预览行（读不到预览时只有意图里的 id / 市场）+ 该笔结论。`partialFillSize` = 撤之前已部分成交的量（非 0 才有，
 * 「撤掉了但先成交了一部分」与「完整撤掉」在卡上分开说）。
 */
export interface CancelCardRow {
  readonly kind: "order" | "twap";
  readonly id: number;
  readonly label: string;
  readonly detail: HlCancelRow | null;
  readonly outcome: HlCancelTargetOutcome | null;
  readonly partialFillSize: string | null;
}

export interface CancelApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly intent: HlCancelIntent;
  /** 建审批那一刻读到的订单要素（与 `intent.targets` 同序）。 */
  readonly preview: HlCancelPreview | null;
  readonly deadline: string | null;
  /** 闸内自动档由策略放行、没经人审：卡上不出确认按钮。 */
  readonly auto: boolean;
  readonly readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：卡上列「本次读过：…」；老服务端 / 没污染为空。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 本 Run 调用过的执行端包（SIGLA-2208，ADR-0260 §2 / ADR-0261 §9）。 */
  readonly executionTargets: readonly ExecutionTargetKind[];
  readonly confirmNotice: OrderApprovalCard["confirmNotice"];
  /** webhook 来件唤起的写（ADR-0305 §6，SIGLA-2445）：卡头「由外部来件触发」+ 信号快照与没过的校验；别的来源为 null。 */
  readonly webhook: WebhookApprovalHeader | null;
  readonly outcome: CancelOutcome | null;
  readonly status: CancelApprovalStatus;
  readonly rows: readonly CancelCardRow[];
}

export interface CancelReceiptCard {
  readonly approvalId: string;
  readonly intent: HlCancelIntent;
  readonly outcome: CancelOutcome;
  /** 快照里几笔、这次撤掉几笔（回执一句话用）。 */
  readonly total: number;
  readonly cancelled: number;
}

const MARKET_TYPES = ["perp", "spot"] as const;
const NETWORKS = ["mainnet", "testnet"] as const;
const SIDES = ["buy", "sell"] as const;
const KINDS = ["order", "twap"] as const;
const FAILURE_CODES: readonly CancelFailureCode[] = [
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

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function decodeTarget(value: unknown): HlCancelTarget | null {
  if (
    !isRecord(value) ||
    !isOneOf(MARKET_TYPES, value["marketType"]) ||
    typeof value["coin"] !== "string" ||
    !isId(value["asset"])
  )
    return null;
  const base = { marketType: value["marketType"], coin: value["coin"], asset: value["asset"] };
  if (value["kind"] === "order" && isId(value["oid"]))
    return { kind: "order", ...base, oid: value["oid"] };
  if (value["kind"] === "twap" && isId(value["twapId"]))
    return { kind: "twap", ...base, twapId: value["twapId"] };
  return null;
}

function decodeIntent(value: unknown): HlCancelIntent | null {
  if (
    !isRecord(value) ||
    value["venue"] !== "hl" ||
    value["action"] !== "cancel" ||
    !isOneOf(NETWORKS, value["network"]) ||
    typeof value["account"] !== "string" ||
    !isOneOf(["orders", "all"] as const, value["selection"]) ||
    !stringOrNull(value["coinFilter"]) ||
    !Array.isArray(value["targets"])
  )
    return null;
  const targets = value["targets"].map(decodeTarget);
  if (targets.length === 0 || targets.some((target) => target === null)) return null;
  return {
    venue: "hl",
    network: value["network"],
    account: value["account"],
    action: "cancel",
    selection: value["selection"],
    coinFilter: value["coinFilter"],
    targets: targets as HlCancelTarget[],
  };
}

function decodeRow(value: unknown): HlCancelRow | null {
  if (
    !isRecord(value) ||
    !isOneOf(KINDS, value["kind"]) ||
    !isId(value["id"]) ||
    !isOneOf(MARKET_TYPES, value["marketType"]) ||
    typeof value["label"] !== "string" ||
    !isOneOf(SIDES, value["side"]) ||
    !stringOrNull(value["orderType"]) ||
    !stringOrNull(value["limitPx"]) ||
    !stringOrNull(value["triggerPx"]) ||
    typeof value["size"] !== "string" ||
    typeof value["reduceOnly"] !== "boolean"
  )
    return null;
  return {
    kind: value["kind"],
    id: value["id"],
    marketType: value["marketType"],
    label: value["label"],
    side: value["side"],
    orderType: value["orderType"],
    limitPx: value["limitPx"],
    triggerPx: value["triggerPx"],
    size: value["size"],
    reduceOnly: value["reduceOnly"],
  };
}

/** 预览坏一行就整份不用（卡退回只按意图的 id 列）。 */
function decodePreview(value: unknown): HlCancelPreview | null {
  if (!isRecord(value) || typeof value["asOf"] !== "string" || !Array.isArray(value["rows"]))
    return null;
  const rows = value["rows"].map(decodeRow);
  if (rows.some((row) => row === null)) return null;
  return { asOf: value["asOf"], rows: rows as HlCancelRow[] };
}

function decodeTargetOutcome(value: unknown): HlCancelTargetOutcome | null {
  if (
    !isRecord(value) ||
    !isOneOf(KINDS, value["kind"]) ||
    !isId(value["id"]) ||
    !isOneOf(HL_CANCEL_TARGET_STATUSES, value["status"]) ||
    !stringOrNull(value["filledSize"]) ||
    !stringOrNull(value["hlStatus"])
  )
    return null;
  return {
    kind: value["kind"],
    id: value["id"],
    status: value["status"],
    filledSize: value["filledSize"],
    hlStatus: value["hlStatus"],
  };
}

function targetsOf(result: unknown): HlCancelTargetOutcome[] {
  if (!isRecord(result) || !Array.isArray(result["targets"])) return [];
  return result["targets"].flatMap((target) => decodeTargetOutcome(target) ?? []);
}

/** 回执 → 结论。执行结果坏形状按「没撤成」显示，不猜撤掉了。 */
function outcomeOf(receipt: ApprovalThreadReceipt): CancelOutcome {
  switch (receipt.status) {
    case "denied":
      return { status: "declined", targets: [] };
    case "expired":
      return { status: "expired", targets: [] };
    case "executed":
      return isRecord(receipt.result) && receipt.result["ok"] === true
        ? { status: "done", targets: targetsOf(receipt.result) }
        : { status: "rejected", failure: "internal", targets: [] };
    case "failed": {
      const result = receipt.result;
      return {
        status: "rejected",
        failure:
          isRecord(result) && isOneOf(FAILURE_CODES, result["error"])
            ? result["error"]
            : "internal",
        targets: targetsOf(result),
      };
    }
  }
}

/** 一条 bot 消息里的撤单确认卡（同一张审批整条线程只在第一次出卡）。建审批失败的调用不出卡。 */
export function cancelApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): CancelApprovalCard[] {
  const cards: CancelApprovalCard[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || getToolName(part) !== HL_CANCEL_ORDERS_TOOL) continue;
    const approvalId = awaitingApprovalIdOf(part);
    if (approvalId === null) continue;
    if (thread.firstCall.get(approvalId) !== callKey(message.id, part.toolCallId)) continue;
    const output = part.output as Record<string, unknown>;
    const intent = decodeIntent(output["intent"]);
    if (intent === null) continue;
    const auto = output["status"] === "executed_within_policy";
    if (!auto && typeof output["deadline"] !== "string") continue;
    const receipt =
      thread.receipts.get(approvalId) ?? (auto ? inlineReceiptOf(approvalId, output) : undefined);
    const outcome = receipt === undefined ? null : outcomeOf(receipt);
    const preview = decodePreview(output["preview"]);
    cards.push({
      toolCallId: part.toolCallId,
      approvalId,
      intent,
      preview,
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
      rows: rowsOf(intent, preview, outcome),
    });
  }
  return cards;
}

/** 意图快照逐笔 → 卡行：预览行按 (kind, id) 配（顺序不靠下标），结论同理。 */
function rowsOf(
  intent: HlCancelIntent,
  preview: HlCancelPreview | null,
  outcome: CancelOutcome | null,
): CancelCardRow[] {
  return intent.targets.map((target) => {
    const id = target.kind === "order" ? target.oid : target.twapId;
    const same = (item: { readonly kind: string; readonly id: number }) =>
      item.kind === target.kind && item.id === id;
    const detail = preview?.rows.find(same) ?? null;
    const result = outcome?.targets.find(same) ?? null;
    const filled = result?.filledSize ?? null;
    return {
      kind: target.kind,
      id,
      label: detail?.label ?? target.coin,
      detail,
      outcome: result,
      partialFillSize:
        result?.status === "cancelled" && filled !== null && safeBN(filled).gt(0) ? filled : null,
    };
  });
}

/** 闸内自动执行的即时输出 → 回执形状（只认已结算的 executed / failed）。 */
function inlineReceiptOf(
  approvalId: string,
  output: Readonly<Record<string, unknown>>,
): ApprovalThreadReceipt | undefined {
  const status = output["approvalStatus"] as ApprovalStatus;
  if (status !== "executed" && status !== "failed") return undefined;
  return {
    approvalId,
    kind: "venue_write",
    action: HL_CANCEL_ORDERS_TOOL,
    intent: output["intent"],
    status,
    result: output["result"],
    resolvedAt: "",
    // 闸内自动执行：策略放行
    decidedBy: "policy",
  };
}

/** 挂在这条消息之后的撤单回执卡（按结算先后）；坏意图跳过。 */
export function cancelReceiptCardsOf(message: UIMessage): CancelReceiptCard[] {
  return receiptsOn(message).flatMap((receipt): CancelReceiptCard[] => {
    if (receipt.action !== HL_CANCEL_ORDERS_TOOL) return [];
    const intent = decodeIntent(receipt.intent);
    if (intent === null) return [];
    const outcome = outcomeOf(receipt);
    return [
      {
        approvalId: receipt.approvalId,
        intent,
        outcome,
        total: intent.targets.length,
        cancelled: outcome.targets.filter((target) => target.status === "cancelled").length,
      },
    ];
  });
}
