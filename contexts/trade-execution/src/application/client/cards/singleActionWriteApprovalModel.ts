// 单 action venue 写的确认卡与回执卡读模型（SIGLA-1838，ADR-0218 §3）：`hl__place_twap` / `hl__adjust_isolated_margin` /
// `hl__set_leverage` 各发一个 L1 action、各一个结论，共用一张按 `kind` 判别的卡（两壳各一个组件按 kind 分支渲染），不为每个 tool 复制一套
// 卡骨架。确认卡按即时输出里的意图 + 预览渲染、状态取该审批的回执；从线程读回来的形状逐字段校验，坏形状不出卡。
import type { UIMessage } from "ai";

import {
  approvalSettledOf,
  receiptsOn,
  type ApprovalThreadIndex,
  type ApprovalThreadReceipt,
} from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { HL_ORDER_ERROR_CODES } from "../../../venues/hl/protocol/hlOrderProtocol";
import {
  HL_ADJUST_ISOLATED_MARGIN_TOOL,
  HL_SET_LEVERAGE_TOOL,
  type HlIsolatedMarginIntent,
  type HlIsolatedMarginQuote,
  type HlLeverageIntent,
  type HlLeverageQuote,
  type HlMarginMode,
  type HlPositionSettingsErrorCode,
} from "../../../venues/hl/protocol/hlPositionSettingsProtocol";
import {
  HL_PLACE_TWAP_TOOL,
  type HlTwapIntent,
  type HlTwapQuote,
} from "../../../venues/hl/protocol/hlTwapProtocol";
import {
  isId,
  venueWriteCallsOf,
  type VenueWriteCallBase,
  type VenueWriteCardStatus,
} from "./venueWriteCardBase";

export type SingleActionWriteStatus = VenueWriteCardStatus;
export type SingleActionWriteFailureCode = HlPositionSettingsErrorCode | "interrupted";

/** 结算后的结论；做成时的回读值按 kind 取（读不到为 null）。 */
export interface SingleActionWriteOutcome {
  readonly status: Exclude<SingleActionWriteStatus, "pending">;
  readonly failure?: SingleActionWriteFailureCode;
  /** TWAP：HL 给的 twapId。 */
  readonly twapId: number | null;
  /** 逐仓保证金：回读到的新保证金 / 强平价。 */
  readonly marginUsd: string | null;
  readonly liquidationPx: string | null;
  /** 杠杆：回读到的新设置。 */
  readonly leverage: number | null;
  readonly marginMode: HlMarginMode | null;
}

type Kinded =
  | { readonly kind: "twap"; readonly intent: HlTwapIntent; readonly preview: HlTwapQuote | null }
  | {
      readonly kind: "isolated_margin";
      readonly intent: HlIsolatedMarginIntent;
      readonly preview: HlIsolatedMarginQuote | null;
    }
  | {
      readonly kind: "leverage";
      readonly intent: HlLeverageIntent;
      readonly preview: HlLeverageQuote | null;
    };

export type SingleActionWriteCard = Kinded &
  Omit<VenueWriteCallBase<unknown>, "intent" | "preview" | "receipt"> & {
    readonly outcome: SingleActionWriteOutcome | null;
    readonly status: SingleActionWriteStatus;
  };

export type SingleActionWriteReceiptCard = Omit<Kinded, "preview"> & {
  readonly approvalId: string;
  readonly outcome: SingleActionWriteOutcome;
};

/** 走这张卡的 tool（`proposalModel` 的建审批 tool 名单也收它们）。 */
export const SINGLE_ACTION_WRITE_TOOLS = [
  HL_PLACE_TWAP_TOOL,
  HL_ADJUST_ISOLATED_MARGIN_TOOL,
  HL_SET_LEVERAGE_TOOL,
] as const;

const NETWORKS = ["mainnet", "testnet"] as const;
const SIDES = ["buy", "sell"] as const;
const MARGIN_MODES = ["cross", "isolated"] as const;
const FAILURE_CODES: readonly SingleActionWriteFailureCode[] = [
  ...HL_ORDER_ERROR_CODES,
  "invalid_input",
  "connector_rate_limited",
  "connector_unavailable",
  "internal",
  "interrupted",
];

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** 意图共有字段（网络 / 账户 / 币 / asset / 标签）。 */
function baseOf(value: Record<string, unknown>) {
  return isOneOf(NETWORKS, value["network"]) &&
    typeof value["account"] === "string" &&
    typeof value["coin"] === "string" &&
    isId(value["asset"]) &&
    typeof value["label"] === "string"
    ? {
        venue: "hl" as const,
        network: value["network"],
        account: value["account"],
        coin: value["coin"],
        asset: value["asset"],
        label: value["label"],
      }
    : null;
}

function decodeTwapIntent(value: unknown): HlTwapIntent | null {
  if (!isRecord(value) || value["venue"] !== "hl" || value["action"] !== "twap") return null;
  const base = baseOf(value);
  if (
    base === null ||
    !isOneOf(["perp", "spot"] as const, value["marketType"]) ||
    !isOneOf(SIDES, value["side"]) ||
    !isNullableString(value["size"]) ||
    !isNullableString(value["notionalUsd"]) ||
    (value["size"] === null) === (value["notionalUsd"] === null) ||
    !isCount(value["minutes"]) ||
    typeof value["randomize"] !== "boolean" ||
    typeof value["reduceOnly"] !== "boolean"
  )
    return null;
  return {
    ...base,
    action: "twap",
    marketType: value["marketType"],
    side: value["side"],
    size: value["size"],
    notionalUsd: value["notionalUsd"],
    minutes: value["minutes"],
    randomize: value["randomize"],
    reduceOnly: value["reduceOnly"],
  };
}

function decodeMarginIntent(value: unknown): HlIsolatedMarginIntent | null {
  if (!isRecord(value) || value["venue"] !== "hl" || value["action"] !== "isolated_margin")
    return null;
  const base = baseOf(value);
  if (
    base === null ||
    !isOneOf(["long", "short"] as const, value["positionSide"]) ||
    !isNullableString(value["amountUsd"]) ||
    !isNullableString(value["targetLeverage"]) ||
    (value["amountUsd"] === null) === (value["targetLeverage"] === null)
  )
    return null;
  return {
    ...base,
    action: "isolated_margin",
    positionSide: value["positionSide"],
    amountUsd: value["amountUsd"],
    targetLeverage: value["targetLeverage"],
  };
}

function decodeLeverageIntent(value: unknown): HlLeverageIntent | null {
  if (!isRecord(value) || value["venue"] !== "hl" || value["action"] !== "leverage") return null;
  const base = baseOf(value);
  if (base === null || !isCount(value["leverage"]) || !isOneOf(MARGIN_MODES, value["marginMode"]))
    return null;
  return {
    ...base,
    action: "leverage",
    leverage: value["leverage"],
    marginMode: value["marginMode"],
  };
}

function strings<K extends string>(
  value: unknown,
  required: readonly K[],
  nullable: readonly K[] = [],
): Record<K, string | null> | null {
  if (!isRecord(value)) return null;
  for (const key of required) if (typeof value[key] !== "string") return null;
  for (const key of nullable) if (!isNullableString(value[key])) return null;
  return Object.fromEntries([...required, ...nullable].map((key) => [key, value[key]])) as Record<
    K,
    string | null
  >;
}

function decodeTwapPreview(value: unknown): HlTwapQuote | null {
  const fields = strings(value, ["asOf", "markPx", "size", "notionalUsd", "suborderSize"] as const);
  if (fields === null || !isRecord(value) || !isCount(value["suborders"])) return null;
  const leverage = value["leverage"];
  if (leverage !== null && !isCount(leverage)) return null;
  return {
    asOf: fields.asOf!,
    markPx: fields.markPx!,
    size: fields.size!,
    notionalUsd: fields.notionalUsd!,
    suborders: value["suborders"],
    suborderSize: fields.suborderSize!,
    leverage,
  };
}

function decodeMarginPreview(value: unknown): HlIsolatedMarginQuote | null {
  const fields = strings(
    value,
    [
      "asOf",
      "markPx",
      "positionSize",
      "positionValueUsd",
      "amountUsd",
      "marginUsd",
      "newMarginUsd",
      "effectiveLeverage",
      "newEffectiveLeverage",
    ] as const,
    ["liquidationPx", "newLiquidationPx", "newLiquidationDistancePct"] as const,
  );
  if (fields === null) return null;
  return {
    asOf: fields.asOf!,
    markPx: fields.markPx!,
    positionSize: fields.positionSize!,
    positionValueUsd: fields.positionValueUsd!,
    amountUsd: fields.amountUsd!,
    marginUsd: fields.marginUsd!,
    newMarginUsd: fields.newMarginUsd!,
    liquidationPx: fields.liquidationPx,
    newLiquidationPx: fields.newLiquidationPx,
    newLiquidationDistancePct: fields.newLiquidationDistancePct,
    effectiveLeverage: fields.effectiveLeverage!,
    newEffectiveLeverage: fields.newEffectiveLeverage!,
  };
}

function decodeLeveragePreview(value: unknown): HlLeverageQuote | null {
  const fields = strings(value, ["asOf", "markPx"] as const, ["positionSize"] as const);
  if (
    fields === null ||
    !isRecord(value) ||
    !isCount(value["maxLeverage"]) ||
    !isCount(value["currentLeverage"]) ||
    !isOneOf(MARGIN_MODES, value["currentMarginMode"])
  )
    return null;
  return {
    asOf: fields.asOf!,
    markPx: fields.markPx!,
    maxLeverage: value["maxLeverage"],
    currentLeverage: value["currentLeverage"],
    currentMarginMode: value["currentMarginMode"],
    positionSize: fields.positionSize,
  };
}

function outcomeOf(receipt: ApprovalThreadReceipt): SingleActionWriteOutcome {
  const settled = approvalSettledOf(receipt, FAILURE_CODES);
  const result = settled.status === "done" ? settled.result : null;
  const string = (key: string) => {
    const value = result?.[key];
    return typeof value === "string" ? value : null;
  };
  return {
    status: settled.status,
    ...(settled.failure === undefined ? {} : { failure: settled.failure }),
    twapId: isId(result?.["twapId"]) ? result["twapId"] : null,
    marginUsd: string("marginUsd"),
    liquidationPx: string("liquidationPx"),
    leverage: isCount(result?.["leverage"]) ? result["leverage"] : null,
    marginMode: isOneOf(MARGIN_MODES, result?.["marginMode"]) ? result["marginMode"] : null,
  };
}

/** 一条 bot 消息里三种单 action 写的确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function singleActionWriteApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): SingleActionWriteCard[] {
  const common = <I>(call: VenueWriteCallBase<I>) => {
    const outcome = call.receipt === null ? null : outcomeOf(call.receipt);
    return {
      toolCallId: call.toolCallId,
      approvalId: call.approvalId,
      deadline: call.deadline,
      auto: call.auto,
      readThirdPartyText: call.readThirdPartyText,
      taintSources: call.taintSources,
      skillsInContext: call.skillsInContext,
      executionTargets: call.executionTargets,
      confirmNotice: call.confirmNotice,
      webhook: call.webhook,
      outcome,
      status: outcome?.status ?? ("pending" as const),
    };
  };
  const cards: SingleActionWriteCard[] = [
    ...venueWriteCallsOf(message, thread, HL_PLACE_TWAP_TOOL, decodeTwapIntent).map(
      (call): SingleActionWriteCard => ({
        ...common(call),
        kind: "twap",
        intent: call.intent,
        preview: decodeTwapPreview(call.preview),
      }),
    ),
    ...venueWriteCallsOf(message, thread, HL_ADJUST_ISOLATED_MARGIN_TOOL, decodeMarginIntent).map(
      (call): SingleActionWriteCard => ({
        ...common(call),
        kind: "isolated_margin",
        intent: call.intent,
        preview: decodeMarginPreview(call.preview),
      }),
    ),
    ...venueWriteCallsOf(message, thread, HL_SET_LEVERAGE_TOOL, decodeLeverageIntent).map(
      (call): SingleActionWriteCard => ({
        ...common(call),
        kind: "leverage",
        intent: call.intent,
        preview: decodeLeveragePreview(call.preview),
      }),
    ),
  ];
  const order = message.parts.flatMap((part) =>
    "toolCallId" in part && typeof part.toolCallId === "string" ? [part.toolCallId] : [],
  );
  return cards.sort((a, b) => order.indexOf(a.toolCallId) - order.indexOf(b.toolCallId));
}

/** 挂在这条消息之后的三种单 action 写的回执卡（按结算先后）；坏意图跳过。 */
export function singleActionWriteReceiptCardsOf(
  message: UIMessage,
): SingleActionWriteReceiptCard[] {
  const actions: readonly string[] = SINGLE_ACTION_WRITE_TOOLS;
  const all = receiptsOn(message).filter((receipt) => actions.includes(receipt.action));
  return all.flatMap((receipt): SingleActionWriteReceiptCard[] => {
    const outcome = outcomeOf(receipt);
    switch (receipt.action) {
      case HL_PLACE_TWAP_TOOL: {
        const intent = decodeTwapIntent(receipt.intent);
        return intent === null
          ? []
          : [{ approvalId: receipt.approvalId, kind: "twap", intent, outcome }];
      }
      case HL_ADJUST_ISOLATED_MARGIN_TOOL: {
        const intent = decodeMarginIntent(receipt.intent);
        return intent === null
          ? []
          : [{ approvalId: receipt.approvalId, kind: "isolated_margin", intent, outcome }];
      }
      case HL_SET_LEVERAGE_TOOL: {
        const intent = decodeLeverageIntent(receipt.intent);
        return intent === null
          ? []
          : [{ approvalId: receipt.approvalId, kind: "leverage", intent, outcome }];
      }
      default:
        return [];
    }
  });
}
