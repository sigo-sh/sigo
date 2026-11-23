// 改单确认卡与回执卡的读模型（SIGLA-1837，ADR-0218 §3「确认卡由意图结构渲染，不由模型复述」）：确认卡按 `hl__modify_order` 即时输出
// 里的**原单快照 + 改成的 wire 值**逐笔渲染（「90,000 → 89,000」），状态取该审批的回执；结论逐笔（改成 / 改前已不在 / 被拒原单仍在 /
// 被拒且原单已被撤 / 未知）。从线程读回来的形状逐字段校验，坏形状不出卡。
import type { UIMessage } from "ai";

import { approvalSettledOf, toolReceiptsOf, type ApprovalThreadIndex } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord, safeBN } from "@sigla/shared-kernel/server";

import {
  HL_MODIFY_ORDER_TOOL,
  HL_MODIFY_TARGET_STATUSES,
  type HlModifyErrorCode,
  type HlModifyIntent,
  type HlModifyQuoteRow,
  type HlModifyTarget,
  type HlModifyTargetOutcome,
} from "../../../venues/hl/protocol/hlModifyProtocol";
import { HL_ORDER_ERROR_CODES } from "../../../venues/hl/protocol/hlOrderProtocol";
import {
  isId,
  venueWriteCallsOf,
  type VenueWriteCallBase,
  type VenueWriteCardStatus,
} from "./venueWriteCardBase";

export type ModifyApprovalStatus = VenueWriteCardStatus;
export type ModifyFailureCode = HlModifyErrorCode | "interrupted";

export interface ModifyOutcome {
  readonly status: Exclude<ModifyApprovalStatus, "pending">;
  readonly failure?: ModifyFailureCode;
  /** 每笔结论（坏形状的项跳过）。 */
  readonly targets: readonly HlModifyTargetOutcome[];
}

/** 一个改动：字段 + 原值 → 新值（新值优先取报价里的 wire 值，没有预览时取入参原样）。 */
export interface ModifyChange {
  readonly field: "limitPx" | "size" | "triggerPx";
  readonly from: string | null;
  readonly to: string;
}

/** 方向的展示口径：perp 按多 / 空，spot 按买 / 卖。 */
export type ModifyRowDirection = "long" | "short" | "buy" | "sell";

export interface ModifyCardRow {
  readonly oid: number;
  readonly label: string;
  readonly direction: ModifyRowDirection;
  readonly target: HlModifyTarget;
  readonly changes: readonly ModifyChange[];
  readonly outcome: HlModifyTargetOutcome | null;
}

export interface ModifyApprovalCard extends Omit<
  VenueWriteCallBase<HlModifyIntent>,
  "preview" | "receipt"
> {
  readonly outcome: ModifyOutcome | null;
  readonly status: ModifyApprovalStatus;
  readonly rows: readonly ModifyCardRow[];
}

export interface ModifyReceiptCard {
  readonly approvalId: string;
  readonly intent: HlModifyIntent;
  readonly outcome: ModifyOutcome;
  readonly total: number;
  readonly modified: number;
}

const MARKET_TYPES = ["perp", "spot"] as const;
const NETWORKS = ["mainnet", "testnet"] as const;
const SIDES = ["buy", "sell"] as const;
const FAILURE_CODES: readonly ModifyFailureCode[] = [
  ...HL_ORDER_ERROR_CODES,
  "invalid_input",
  "connector_rate_limited",
  "connector_unavailable",
  "internal",
  "interrupted",
];

function decodeValues(value: unknown, sizeRequired: boolean) {
  if (
    !isRecord(value) ||
    !isNullableString(value["limitPx"]) ||
    !isNullableString(value["triggerPx"]) ||
    !(sizeRequired ? typeof value["size"] === "string" : isNullableString(value["size"]))
  )
    return null;
  return value as { limitPx: string | null; size: string | null; triggerPx: string | null };
}

function decodeTarget(value: unknown): HlModifyTarget | null {
  if (
    !isRecord(value) ||
    !isId(value["oid"]) ||
    !isOneOf(MARKET_TYPES, value["marketType"]) ||
    typeof value["coin"] !== "string" ||
    !isId(value["asset"]) ||
    typeof value["label"] !== "string" ||
    !isOneOf(SIDES, value["side"]) ||
    typeof value["orderType"] !== "string" ||
    !isOneOf(["limit", "trigger"] as const, value["kind"]) ||
    !(value["tpsl"] === null || isOneOf(["tp", "sl"] as const, value["tpsl"])) ||
    typeof value["isMarket"] !== "boolean" ||
    typeof value["reduceOnly"] !== "boolean" ||
    typeof value["isPositionTpsl"] !== "boolean" ||
    !isNullableString(value["cloid"])
  )
    return null;
  const from = decodeValues(value["from"], true);
  const to = decodeValues(value["to"], false);
  if (from === null || to === null || typeof from.limitPx !== "string") return null;
  return {
    oid: value["oid"],
    marketType: value["marketType"],
    coin: value["coin"],
    asset: value["asset"],
    label: value["label"],
    side: value["side"],
    orderType: value["orderType"],
    kind: value["kind"],
    tpsl: value["tpsl"],
    isMarket: value["isMarket"],
    reduceOnly: value["reduceOnly"],
    isPositionTpsl: value["isPositionTpsl"],
    cloid: value["cloid"],
    from: { limitPx: from.limitPx, size: from.size!, triggerPx: from.triggerPx },
    to: { limitPx: to.limitPx, size: to.size, triggerPx: to.triggerPx },
  };
}

function decodeIntent(value: unknown): HlModifyIntent | null {
  if (
    !isRecord(value) ||
    value["venue"] !== "hl" ||
    value["action"] !== "modify" ||
    !isOneOf(NETWORKS, value["network"]) ||
    typeof value["account"] !== "string" ||
    !Array.isArray(value["targets"])
  )
    return null;
  const targets = value["targets"].map(decodeTarget);
  if (targets.length === 0 || targets.some((target) => target === null)) return null;
  return {
    venue: "hl",
    network: value["network"],
    account: value["account"],
    action: "modify",
    targets: targets as HlModifyTarget[],
  };
}

/** 预览行（只取渲染要的 wire 值）；坏一行就整份不用。 */
function decodePreviewRows(
  value: unknown,
): Pick<HlModifyQuoteRow, "oid" | "limitPx" | "size" | "triggerPx">[] | null {
  if (!isRecord(value) || !Array.isArray(value["rows"])) return null;
  const rows = value["rows"].map((row) =>
    isRecord(row) &&
    isId(row["oid"]) &&
    typeof row["limitPx"] === "string" &&
    typeof row["size"] === "string" &&
    isNullableString(row["triggerPx"])
      ? { oid: row["oid"], limitPx: row["limitPx"], size: row["size"], triggerPx: row["triggerPx"] }
      : null,
  );
  return rows.some((row) => row === null)
    ? null
    : (rows as Pick<HlModifyQuoteRow, "oid" | "limitPx" | "size" | "triggerPx">[]);
}

function decodeTargetOutcome(value: unknown): HlModifyTargetOutcome | null {
  if (
    !isRecord(value) ||
    !isId(value["oid"]) ||
    !isOneOf(HL_MODIFY_TARGET_STATUSES, value["status"]) ||
    !(value["newOid"] === null || isId(value["newOid"])) ||
    !isNullableString(value["hlMessage"]) ||
    !isNullableString(value["hlStatus"])
  )
    return null;
  return {
    oid: value["oid"],
    status: value["status"],
    newOid: value["newOid"],
    hlMessage: value["hlMessage"],
    hlStatus: value["hlStatus"],
  };
}

function outcomeOf(receipt: Parameters<typeof approvalSettledOf>[0]): ModifyOutcome {
  const settled = approvalSettledOf(receipt, FAILURE_CODES);
  const targets = Array.isArray(settled.result?.["targets"])
    ? (settled.result["targets"] as unknown[]).flatMap(
        (target) => decodeTargetOutcome(target) ?? [],
      )
    : [];
  return {
    status: settled.status,
    ...(settled.failure === undefined ? {} : { failure: settled.failure }),
    targets,
  };
}

/** HL 原值（`frontendOpenOrders` 的 "66000.0"）规范成最短十进制，与 wire 新值同口径（卡上不出「66,000.0 → 65,500」）。 */
function canonical(value: string | null): string | null {
  if (value === null) return null;
  const n = safeBN(value);
  return n.isFinite() ? n.toFixed() : value;
}

function changesOf(
  target: HlModifyTarget,
  wire: Pick<HlModifyQuoteRow, "limitPx" | "size" | "triggerPx"> | undefined,
): ModifyChange[] {
  const changes: ModifyChange[] = [];
  if (target.to.triggerPx !== null)
    changes.push({
      field: "triggerPx",
      from: canonical(target.from.triggerPx),
      to: wire?.triggerPx ?? target.to.triggerPx,
    });
  if (target.to.limitPx !== null)
    changes.push({
      field: "limitPx",
      from: canonical(target.from.limitPx),
      to: wire?.limitPx ?? target.to.limitPx,
    });
  if (target.to.size !== null)
    changes.push({
      field: "size",
      from: canonical(target.from.size),
      to: wire?.size ?? target.to.size,
    });
  return changes;
}

function directionOf(target: HlModifyTarget): ModifyRowDirection {
  if (target.marketType === "spot") return target.side;
  return target.side === "buy" ? "long" : "short";
}

/** 一条 bot 消息里的改单确认卡（同一张审批整条线程只在第一次出卡）。 */
export function modifyApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): ModifyApprovalCard[] {
  return venueWriteCallsOf(message, thread, HL_MODIFY_ORDER_TOOL, decodeIntent).map((call) => {
    const outcome = call.receipt === null ? null : outcomeOf(call.receipt);
    const preview = decodePreviewRows(call.preview);
    return {
      toolCallId: call.toolCallId,
      approvalId: call.approvalId,
      intent: call.intent,
      deadline: call.deadline,
      auto: call.auto,
      readThirdPartyText: call.readThirdPartyText,
      taintSources: call.taintSources,
      skillsInContext: call.skillsInContext,
      executionTargets: call.executionTargets,
      confirmNotice: call.confirmNotice,
      webhook: call.webhook,
      outcome,
      status: outcome?.status ?? "pending",
      rows: call.intent.targets.map((target) => ({
        oid: target.oid,
        label: target.label,
        direction: directionOf(target),
        target,
        changes: changesOf(
          target,
          preview?.find((row) => row.oid === target.oid),
        ),
        outcome: outcome?.targets.find((row) => row.oid === target.oid) ?? null,
      })),
    };
  });
}

/** 挂在这条消息之后的改单回执卡（按结算先后）；坏意图跳过。 */
export function modifyReceiptCardsOf(message: UIMessage): ModifyReceiptCard[] {
  return toolReceiptsOf(message, HL_MODIFY_ORDER_TOOL).flatMap((receipt): ModifyReceiptCard[] => {
    const intent = decodeIntent(receipt.intent);
    if (intent === null) return [];
    const outcome = outcomeOf(receipt);
    return [
      {
        approvalId: receipt.approvalId,
        intent,
        outcome,
        total: intent.targets.length,
        modified: outcome.targets.filter((target) => target.status === "modified").length,
      },
    ];
  });
}
