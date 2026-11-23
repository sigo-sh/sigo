import type { UIMessage } from "ai";

import { isRecord } from "@sigla/shared-kernel/server";

import {
  awaitingApprovalIdOf,
  readThirdPartyTextOf,
  receiptsOn,
  skillsInContextOutputOf,
  taintSourcesOf,
  type ApprovalThreadIndex,
  type ApprovalThreadReceipt,
} from "./approvalThread";
import { callKey } from "./callKey";
import type { SkillInContext } from "./skillVocab";
import type { TaintSource } from "./taintSource";
import { getToolName, isToolUIPart } from "./toolParts";

// 提案确认卡（propose 类 / 持久变更）的投影原语（SIG-234 从核心 `proposalModel` 抽出）：确认卡按写 tool 即时输出里的**意图快照**渲染、状态取线程里
// 该审批的回执；回执卡按回执渲染、跟在它挂的那条消息之后。不读模型的复述文字。持有提案的 context（核心画像、routines、connectors）各自按 tool
// 解码意图、归类拒绝原因，拼出自己的判别联合卡。

/**
 * - `pending`：等用户批准 / 拒绝（服务端还没结算；跨断线 / 驱逐都在）；
 * - `saved` / `full`：批准后执行完——落库成功 / 画像已满没写；
 * - `rejected`：批准后被服务端拒（原因码在卡的 `rejection`）；
 * - `declined` / `expired`：用户拒绝 / 过了 deadline 没答（永不执行）；
 * - `failed`：执行出错 / 被打断。
 * 「执行中」是答卡那一端的本地态（请求在途），不在这里。
 */
export type ProposalStatus =
  "pending" | "saved" | "full" | "rejected" | "declined" | "expired" | "failed";

export interface ProposalCardBase {
  readonly toolCallId: string;
  /** 答卡用；SIGLA-1831 之前的存量卡（Think 审批 part）没有、也答不了 → null。 */
  readonly approvalId: string | null;
  readonly status: ProposalStatus;
  /** 提出它的模型上下文读过第三方文本（闸理由码 `tainted_context`，ADR-0220 §5）：卡上标「读过第三方文本」。 */
  readonly readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：卡上列「本次读过：…」；老服务端 / 没污染为空。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 写入是模型自己推断的（理由码 `model_inferred`，SIGLA-2022）：卡上写「<bot> 的推断」。 */
  readonly inferred: boolean;
}

/** 执行失败时按 tool 归类拒绝原因：认得的码 → `rejected` + 原因；画像已满 → `full`；不认得 → null（按 `failed`）。 */
export type ProposalRejectionOf<R> = (
  tool: string,
  error: unknown,
) => { readonly status: "full" } | { readonly status: "rejected"; readonly rejection: R } | null;

export interface ProposalSettlement<R> {
  readonly status: Exclude<ProposalStatus, "pending">;
  readonly rejection?: R;
}

/** 回执 → 卡状态 + 拒绝原因。 */
export function proposalOutcomeOf<R>(
  receipt: ApprovalThreadReceipt,
  rejectionOf: ProposalRejectionOf<R>,
): ProposalSettlement<R> {
  switch (receipt.status) {
    case "denied":
      return { status: "declined" };
    case "expired":
      return { status: "expired" };
    case "executed":
      return { status: "saved" };
    case "failed": {
      const result = receipt.result;
      if (!isRecord(result)) return { status: "failed" };
      return rejectionOf(receipt.action, result["error"]) ?? { status: "failed" };
    }
  }
}

/**
 * 没有审批 id 的卡：建审批失败（`output-error`）或 SIGLA-1831 之前的存量卡（Think `needsApproval` 挂起的 part，结论照旧读 part；还挂着的已无从
 * 答复，按过期显示）。还在流里的（input-streaming / input-available）→ null，先不出卡。
 */
function legacyOutcomeOf<R>(
  tool: string,
  part: { readonly state: string; readonly output?: unknown },
  rejectionOf: ProposalRejectionOf<R>,
): (ProposalSettlement<R> & { readonly status: ProposalStatus }) | null {
  switch (part.state) {
    case "approval-requested":
    case "approval-responded":
      return { status: "expired" };
    case "output-available": {
      const output = part.output;
      if (isRecord(output) && output["ok"] === false) {
        return rejectionOf(tool, output["error"]) ?? { status: "failed" };
      }
      return { status: "saved" };
    }
    case "output-denied":
      return { status: "declined" };
    case "output-error":
      return { status: "failed" };
    default:
      return null;
  }
}

/** 写 tool 即时输出的理由码里有 `model_inferred`（画像写入是模型推断的，SIGLA-2022）。 */
export function inferredOf(output: unknown): boolean {
  return (
    isRecord(output) &&
    Array.isArray(output["reasonCodes"]) &&
    output["reasonCodes"].includes("model_inferred")
  );
}

/** 一次提案调用（尚未解码意图）：卡的公共部分 + 意图原样 + 按 tool 归好的拒绝原因。 */
export interface ProposalCall<T extends string, R> {
  readonly tool: T;
  readonly intent: unknown;
  readonly base: ProposalCardBase;
  readonly rejection?: R;
}

/**
 * 一条 bot 消息里 `tools` 的提案调用（按 tool 调用顺序）。`thread` = 整条线程的审批索引：状态取回执；同一张审批（同一意图被重复提议、服务端复用了
 * 那张）整条线程只在第一次出卡。`skip` 跳过不出卡的调用（如画像 tool 当场写完的出记忆行）。
 */
export function proposalCallsOf<T extends string, R>(
  message: UIMessage,
  thread: ApprovalThreadIndex,
  tools: readonly T[],
  rejectionOf: ProposalRejectionOf<R>,
  skip?: (part: UIMessage["parts"][number]) => boolean,
): ProposalCall<T, R>[] {
  const calls: ProposalCall<T, R>[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part)) continue;
    const name = getToolName(part);
    const tool = tools.find((candidate) => candidate === name);
    if (tool === undefined || skip?.(part) === true) continue;
    const approvalId = awaitingApprovalIdOf(part);
    if (approvalId !== null) {
      if (thread.firstCall.get(approvalId) !== callKey(message.id, part.toolCallId)) continue;
      const receipt = thread.receipts.get(approvalId);
      const outcome: { readonly status: ProposalStatus; readonly rejection?: R } =
        receipt === undefined ? { status: "pending" } : proposalOutcomeOf(receipt, rejectionOf);
      const output = part.output as Record<string, unknown>;
      calls.push({
        tool,
        intent: output["intent"],
        base: {
          toolCallId: part.toolCallId,
          approvalId,
          status: outcome.status,
          readThirdPartyText: readThirdPartyTextOf(output),
          taintSources: taintSourcesOf(output),
          skillsInContext: skillsInContextOutputOf(output),
          inferred: inferredOf(output),
        },
        ...(outcome.rejection === undefined ? {} : { rejection: outcome.rejection }),
      });
      continue;
    }
    const legacy = legacyOutcomeOf(tool, part, rejectionOf);
    if (legacy === null) continue;
    calls.push({
      tool,
      intent: part.input,
      base: {
        toolCallId: part.toolCallId,
        approvalId: null,
        status: legacy.status,
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        inferred: false,
      },
      ...(legacy.rejection === undefined ? {} : { rejection: legacy.rejection }),
    });
  }
  return calls;
}

/** 一张提案回执（挂在结算那一刻的末条消息上）：卡的公共部分 + 意图 + 结果原样。 */
export interface ProposalReceiptCall<T extends string, R> extends ProposalCall<T, R> {
  readonly approvalId: string;
  readonly status: Exclude<ProposalStatus, "pending">;
  readonly result: unknown;
}

/** 挂在这条消息之后的 `tools` 提案回执（按结算先后）；`skip` 跳过不出回执卡的（如已撤销的画像写入）。 */
export function proposalReceiptsOf<T extends string, R>(
  message: UIMessage,
  tools: readonly T[],
  rejectionOf: ProposalRejectionOf<R>,
  skip?: (receipt: ApprovalThreadReceipt) => boolean,
): ProposalReceiptCall<T, R>[] {
  return receiptsOn(message).flatMap((receipt): ProposalReceiptCall<T, R>[] => {
    const tool = tools.find((candidate) => candidate === receipt.action);
    if (tool === undefined || skip?.(receipt) === true) return [];
    const { status, rejection } = proposalOutcomeOf(receipt, rejectionOf);
    return [
      {
        tool,
        intent: receipt.intent,
        approvalId: receipt.approvalId,
        status,
        result: receipt.result,
        base: {
          toolCallId: "",
          approvalId: receipt.approvalId,
          status,
          readThirdPartyText: false,
          taintSources: [],
          skillsInContext: [],
          inferred: false,
        },
        ...(rejection === undefined ? {} : { rejection }),
      },
    ];
  });
}

/**
 * 几个 context 各自出的确认卡合成一条消息里的卡列（两壳按卡分派渲染）：按卡对应的 tool 调用在消息里的先后排，同一 context 内原有顺序不变。
 */
export function inToolCallOrder<C extends { readonly toolCallId: string }>(
  message: UIMessage,
  cards: readonly C[],
): C[] {
  const order = new Map<string, number>();
  message.parts.forEach((part, index) => {
    if (isToolUIPart(part)) order.set(part.toolCallId, index);
  });
  const rank = (card: C) => order.get(card.toolCallId) ?? Number.MAX_SAFE_INTEGER;
  return [...cards].sort((a, b) => rank(a) - rank(b));
}

/** 几个 context 各自出的回执卡合成一列：按回执挂在消息 metadata 上的先后（结算先后）排。 */
export function inReceiptOrder<C extends { readonly approvalId: string }>(
  message: UIMessage,
  cards: readonly C[],
): C[] {
  const order = new Map(receiptsOn(message).map((receipt, index) => [receipt.approvalId, index]));
  const rank = (card: C) => order.get(card.approvalId) ?? Number.MAX_SAFE_INTEGER;
  return [...cards].sort((a, b) => rank(a) - rank(b));
}
