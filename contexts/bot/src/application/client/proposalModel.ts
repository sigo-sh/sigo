// 画像确认卡与回执卡的读模型（SIGLA-2022）：确认卡按画像 tool 即时输出里的**意图快照**渲染、状态取线程里该审批的回执（服务端挂在消息
// metadata 上）；回执卡按回执渲染、跟在它挂的那条消息之后。不读模型的复述文字。画像写入新增 / 替换带 `before`，画像退役只有正文；画像 tool 当场
// 写完的不出卡，出记忆行（`profileMemoryModel.ts`）。投影原语（审批索引、提案调用与回执的公共骨架）在 `@sigla/agent-tooling`；Routine 提案卡归
// routines、连接授予卡归 connectors（SIG-234，核心按卡分派），两壳把三处的卡按 tool 调用顺序合起来渲染。
import { getToolName, isToolUIPart, type UIMessage } from "ai";

import {
  proposalCallsOf,
  proposalReceiptsOf,
  type ApprovalThreadIndex,
  type ApprovalThreadReceipt,
  type ProposalCardBase,
  type ProposalRejectionOf,
  type ProposalStatus,
  type TaintSource,
} from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { decodeProfileWriteOutcome } from "../../domain/value-objects/profileOutcomeWire";
import {
  PROFILE_TOOL_NAMES,
  PROFILE_WRITE_REJECTIONS,
  type ProfileToolName,
  type ProfileWriteRejection,
} from "../../domain/value-objects/proposalProtocol";

export interface ProfileProposalCard extends ProposalCardBase {
  readonly tool: "save_profile_entry";
  /** 要写进画像的一条。 */
  readonly body: string;
  /** 替换时被替换的旧条目正文；新增 → null。 */
  readonly before: string | null;
  /** 仅 `rejected`：要替换的条目已被改过。 */
  readonly rejection?: ProfileWriteRejection;
}

export interface ProfileRetireProposalCard extends ProposalCardBase {
  readonly tool: "retire_profile_entry";
  /** 要不再记住的那条的正文。 */
  readonly body: string;
  /** 仅 `rejected`：那条已被改过 / 删掉。 */
  readonly rejection?: ProfileWriteRejection;
}

/** 画像的两种确认卡。 */
export type ProfileCard = ProfileProposalCard | ProfileRetireProposalCard;

/** 画像写入的回执卡：一张审批结算了（追加在结算那一刻的末条消息之后）。 */
export type ProfileReceiptCard =
  | {
      readonly approvalId: string;
      readonly tool: "save_profile_entry";
      readonly status: Exclude<ProposalStatus, "pending">;
      readonly body: string;
      readonly before: string | null;
    }
  | {
      readonly approvalId: string;
      readonly tool: "retire_profile_entry";
      readonly status: Exclude<ProposalStatus, "pending">;
      readonly body: string;
    };

function bodyOf(value: unknown): string | null {
  return isRecord(value) && typeof value["body"] === "string" && value["body"] !== ""
    ? value["body"]
    : null;
}

/** 画像写入的意图（`ProfileWriteIntent`）：新增 / 替换给正文，替换另给旧条目正文；退役给那条的正文。坏形状 → null。 */
function profileWriteOf(
  intent: unknown,
): { readonly body: string; readonly before: string | null } | null {
  if (!isRecord(intent)) return null;
  const body = bodyOf(intent);
  if (body === null) return null;
  if (intent["op"] === "add") return { body, before: null };
  if (intent["op"] !== "replace") return null;
  const before = bodyOf(intent["before"]);
  return before === null ? null : { body, before };
}

function profileRetireOf(intent: unknown): string | null {
  return isRecord(intent) && intent["op"] === "retire" ? bodyOf(intent["entry"]) : null;
}

/** 画像写入执行失败：写满 → `full`；条目已被改过 → `rejected`；其余按 `failed`。 */
const profileRejectionOf: ProposalRejectionOf<ProfileWriteRejection> = (_tool, error) => {
  if (error === "profile_full") return { status: "full" };
  return isOneOf(PROFILE_WRITE_REJECTIONS, error) ? { status: "rejected", rejection: error } : null;
};

/** 画像 tool 当场写完的即时输出（`saved` / `not_saved`，SIGLA-2022）。 */
export function isProfileAutoWrite(part: UIMessage["parts"][number]): boolean {
  if (!isToolUIPart(part) || !isOneOf(PROFILE_TOOL_NAMES, getToolName(part))) return false;
  if (part.state !== "output-available") return false;
  const output: unknown = part.output;
  return isRecord(output) && (output["status"] === "saved" || output["status"] === "not_saved");
}

/** 意图 + 状态 → 卡；意图坏形状 → null（不出卡）。 */
function cardOf(
  tool: ProfileToolName,
  intent: unknown,
  base: ProposalCardBase,
  rejection: ProfileWriteRejection | undefined,
): ProfileCard | null {
  const known = rejection === undefined ? {} : { rejection };
  if (tool === "save_profile_entry") {
    const write = profileWriteOf(intent);
    return write === null ? null : { ...base, tool, ...write, ...known };
  }
  const body = profileRetireOf(intent);
  return body === null ? null : { ...base, tool, body, ...known };
}

/**
 * 一条 bot 消息里的画像确认卡（按 tool 调用顺序）。`thread` = 整条线程的审批索引：状态取回执；同一张审批整条线程只在第一次出卡。画像 tool
 * 当场写完（`saved` / `not_saved`）的不出卡，出记忆行（`profileMemoryNotesOf`）。
 */
export function profileProposalsOf(message: UIMessage, thread: ApprovalThreadIndex): ProfileCard[] {
  return proposalCallsOf(
    message,
    thread,
    PROFILE_TOOL_NAMES,
    profileRejectionOf,
    isProfileAutoWrite,
  ).flatMap((call) => {
    const card = cardOf(call.tool, call.intent, call.base, call.rejection);
    return card === null ? [] : [card];
  });
}

/** 画像写入被用户撤销过（结果带 `undoneAt`）：撤销那一刻重挂的回执是给模型历史看的，结论在记忆行上，不另出回执卡。 */
function isUndoneProfileWrite(receipt: ApprovalThreadReceipt): boolean {
  const outcome = decodeProfileWriteOutcome(receipt.result);
  return outcome !== null && outcome.ok && outcome.undoneAt !== null;
}

/** 挂在这条消息之后的画像回执卡（按结算先后）；坏意图 / 已撤销的画像写入跳过。 */
export function profileReceiptCardsOf(message: UIMessage): ProfileReceiptCard[] {
  return proposalReceiptsOf(
    message,
    PROFILE_TOOL_NAMES,
    profileRejectionOf,
    isUndoneProfileWrite,
  ).flatMap((call): ProfileReceiptCard[] => {
    const card = cardOf(call.tool, call.intent, call.base, call.rejection);
    if (card === null) return [];
    const base = { approvalId: call.approvalId, status: call.status } as const;
    return card.tool === "save_profile_entry"
      ? [{ ...base, tool: card.tool, body: card.body, before: card.before }]
      : [{ ...base, tool: card.tool, body: card.body }];
  });
}

/** 画像确认卡为什么要你确认（两壳共用，SIGLA-2024）：读过第三方文本（上下文级标记，或本 Run 读过网页）+ 来源域名 / 是 bot 的推断。 */
export interface ProfileProposalReasons {
  readonly tainted: boolean;
  /** 污染来源（ADR-0292 §1）：非空时卡上列「本次读过：…」，取代域名。 */
  readonly taintSources: readonly TaintSource[];
  /** 本 Run 读过的网页域名（可能为空）。 */
  readonly domains: readonly string[];
  readonly inferred: boolean;
}

export function profileProposalReasons(
  card: {
    readonly readThirdPartyText: boolean;
    readonly taintSources: readonly TaintSource[];
    readonly inferred: boolean;
  },
  /** 本 Run 读过网页 → 来源域名（可能为空）；没读过 → null。 */
  untrustedDomains: readonly string[] | null,
): ProfileProposalReasons {
  return {
    tainted: card.readThirdPartyText || card.taintSources.length > 0 || untrustedDomains !== null,
    taintSources: card.taintSources,
    domains: untrustedDomains ?? [],
    inferred: card.inferred,
  };
}
