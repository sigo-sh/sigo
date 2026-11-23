// 仓位止盈止损确认卡与回执卡的读模型（SIGLA-1837，ADR-0218 §3）：确认卡按 `hl__set_position_tpsl` 即时输出里的意图（tp / sl / trailing +
// 要替换的旧单快照）+ 预览（mark / 仓位 / wire 触发价）渲染，状态取该审批的回执；结论逐腿（挂上 / 被拒 / 未知）+ 旧单（换掉 / 已不在 /
// 保留 / 未知）。从线程读回来的形状逐字段校验，坏形状不出卡。
import type { UIMessage } from "ai";

import { approvalSettledOf, toolReceiptsOf, type ApprovalThreadIndex } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { HL_ORDER_ERROR_CODES } from "../../../venues/hl/protocol/hlOrderProtocol";
import {
  HL_SET_POSITION_TPSL_TOOL,
  HL_TPSL_REPLACED_STATUSES,
  type HlPositionStop,
  type HlPositionTpslErrorCode,
  type HlPositionTpslIntent,
  type HlPositionTpslLegOutcome,
  type HlPositionTpslPreview,
  type HlPositionTpslReplaced,
  type HlPositionTpslReplacedOutcome,
} from "../../../venues/hl/protocol/hlPositionTpslProtocol";
import {
  isId,
  venueWriteCallsOf,
  type VenueWriteCallBase,
  type VenueWriteCardStatus,
} from "./venueWriteCardBase";

export type PositionTpslApprovalStatus = VenueWriteCardStatus;
export type PositionTpslFailureCode = HlPositionTpslErrorCode | "interrupted";

export interface PositionTpslOutcome {
  readonly status: Exclude<PositionTpslApprovalStatus, "pending">;
  readonly failure?: PositionTpslFailureCode;
  readonly legs: readonly HlPositionTpslLegOutcome[];
  readonly replaced: readonly HlPositionTpslReplacedOutcome[];
}

export interface PositionTpslApprovalCard extends Omit<
  VenueWriteCallBase<HlPositionTpslIntent>,
  "preview" | "receipt"
> {
  readonly preview: HlPositionTpslPreview | null;
  /** 被设止盈止损的仓位方向（意图的 `side` 是平仓方向：卖 = 多仓）。 */
  readonly positionSide: "long" | "short";
  readonly outcome: PositionTpslOutcome | null;
  readonly status: PositionTpslApprovalStatus;
}

export interface PositionTpslReceiptCard {
  readonly approvalId: string;
  readonly intent: HlPositionTpslIntent;
  readonly outcome: PositionTpslOutcome;
}

const NETWORKS = ["mainnet", "testnet"] as const;
const SIDES = ["buy", "sell"] as const;
const SLOTS = ["tp", "sl"] as const;
const FAILURE_CODES: readonly PositionTpslFailureCode[] = [
  ...HL_ORDER_ERROR_CODES,
  "invalid_input",
  "connector_rate_limited",
  "connector_unavailable",
  "internal",
  "interrupted",
];

function decodeStop(value: unknown): HlPositionStop | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (value["kind"] === "trigger" && typeof value["triggerPx"] === "string")
    return { kind: "trigger", triggerPx: value["triggerPx"] };
  const retracement = value["retracement"];
  if (
    value["kind"] === "trailing" &&
    isRecord(retracement) &&
    isOneOf(["pct", "px"] as const, retracement["kind"]) &&
    typeof retracement["value"] === "string" &&
    isNullableString(value["activationPx"])
  )
    return {
      kind: "trailing",
      retracement: { kind: retracement["kind"], value: retracement["value"] },
      activationPx: value["activationPx"],
    };
  return undefined;
}

function decodeReplaced(value: unknown): HlPositionTpslReplaced | null {
  return isRecord(value) &&
    isId(value["oid"]) &&
    isOneOf(SLOTS, value["slot"]) &&
    typeof value["orderType"] === "string" &&
    isNullableString(value["triggerPx"])
    ? {
        oid: value["oid"],
        slot: value["slot"],
        orderType: value["orderType"],
        triggerPx: value["triggerPx"],
      }
    : null;
}

function decodeIntent(value: unknown): HlPositionTpslIntent | null {
  if (
    !isRecord(value) ||
    value["venue"] !== "hl" ||
    value["action"] !== "position_tpsl" ||
    !isOneOf(NETWORKS, value["network"]) ||
    typeof value["account"] !== "string" ||
    typeof value["coin"] !== "string" ||
    !isId(value["asset"]) ||
    typeof value["label"] !== "string" ||
    !isOneOf(SIDES, value["side"]) ||
    !isNullableString(value["tpTriggerPx"]) ||
    !Array.isArray(value["replaces"])
  )
    return null;
  const sl = decodeStop(value["sl"]);
  const replaces = value["replaces"].map(decodeReplaced);
  if (sl === undefined || replaces.some((order) => order === null)) return null;
  if (value["tpTriggerPx"] === null && sl === null) return null;
  return {
    venue: "hl",
    network: value["network"],
    account: value["account"],
    action: "position_tpsl",
    coin: value["coin"],
    asset: value["asset"],
    label: value["label"],
    side: value["side"],
    tpTriggerPx: value["tpTriggerPx"],
    sl,
    replaces: replaces as HlPositionTpslReplaced[],
  };
}

function decodePreview(value: unknown): HlPositionTpslPreview | null {
  if (
    !isRecord(value) ||
    typeof value["asOf"] !== "string" ||
    typeof value["markPx"] !== "string" ||
    !isNullableString(value["entryPx"]) ||
    typeof value["positionSize"] !== "string" ||
    !isNullableString(value["tpTriggerPx"]) ||
    !isNullableString(value["slTriggerPx"]) ||
    !isNullableString(value["activationPx"])
  )
    return null;
  return {
    asOf: value["asOf"],
    markPx: value["markPx"],
    entryPx: value["entryPx"],
    positionSize: value["positionSize"],
    tpTriggerPx: value["tpTriggerPx"],
    slTriggerPx: value["slTriggerPx"],
    activationPx: value["activationPx"],
  };
}

function decodeLeg(value: unknown): HlPositionTpslLegOutcome | null {
  return isRecord(value) &&
    isOneOf(SLOTS, value["slot"]) &&
    isOneOf(["trigger", "trailing"] as const, value["kind"]) &&
    isOneOf(["placed", "rejected", "unknown"] as const, value["status"]) &&
    (value["oid"] === null || isId(value["oid"])) &&
    isNullableString(value["hlMessage"])
    ? {
        slot: value["slot"],
        kind: value["kind"],
        status: value["status"],
        oid: value["oid"],
        hlMessage: value["hlMessage"],
      }
    : null;
}

function decodeReplacedOutcome(value: unknown): HlPositionTpslReplacedOutcome | null {
  return isRecord(value) &&
    isId(value["oid"]) &&
    isOneOf(HL_TPSL_REPLACED_STATUSES, value["status"])
    ? { oid: value["oid"], status: value["status"] }
    : null;
}

function outcomeOf(receipt: Parameters<typeof approvalSettledOf>[0]): PositionTpslOutcome {
  const settled = approvalSettledOf(receipt, FAILURE_CODES);
  const list = <T>(key: string, decode: (value: unknown) => T | null): T[] =>
    Array.isArray(settled.result?.[key])
      ? (settled.result[key] as unknown[]).flatMap((item) => decode(item) ?? [])
      : [];
  return {
    status: settled.status,
    ...(settled.failure === undefined ? {} : { failure: settled.failure }),
    legs: list("legs", decodeLeg),
    replaced: list("replaced", decodeReplacedOutcome),
  };
}

/** 一条 bot 消息里的仓位止盈止损确认卡（同一张审批整条线程只在第一次出卡）。 */
export function positionTpslApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): PositionTpslApprovalCard[] {
  return venueWriteCallsOf(message, thread, HL_SET_POSITION_TPSL_TOOL, decodeIntent).map((call) => {
    const outcome = call.receipt === null ? null : outcomeOf(call.receipt);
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
      preview: decodePreview(call.preview),
      positionSide: call.intent.side === "sell" ? "long" : "short",
      outcome,
      status: outcome?.status ?? "pending",
    };
  });
}

/** 挂在这条消息之后的仓位止盈止损回执卡（按结算先后）；坏意图跳过。 */
export function positionTpslReceiptCardsOf(message: UIMessage): PositionTpslReceiptCard[] {
  return toolReceiptsOf(message, HL_SET_POSITION_TPSL_TOOL).flatMap(
    (receipt): PositionTpslReceiptCard[] => {
      const intent = decodeIntent(receipt.intent);
      return intent === null
        ? []
        : [{ approvalId: receipt.approvalId, intent, outcome: outcomeOf(receipt) }];
    },
  );
}
