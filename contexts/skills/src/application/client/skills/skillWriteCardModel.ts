// bot 自写 skill 的确认卡读模型（SIGLA-2490，ADR-0307 §8 / §7.6；形态照 `persistent_change` 卡）：`save_skill` 进卡（`awaiting_approval`）时，
// 在那条 bot 回答里出一张卡——新建显示全文（默认折叠前 20 行）、修改显示相对 `baseVersion` 的字段 diff；`changeNote`、写出后的信任、污染来源、
// 不可训练标记；将让已启用的可信 skill 变不可信且没有目录描述时事先写明「将被停用」并给目录描述输入框。状态取回执；不支持带修改批准。
import { getToolName, isToolUIPart, type UIMessage } from "ai";

import {
  callKey,
  type SkillInContext,
  type SkillTrust,
  type TaintSource,
} from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { taintHasNoTrainingContent } from "../../../domain/skills/content/skillNoTraining";
import type { SkillReference } from "../../../domain/skills/content/skillReferences";
import {
  SKILL_REQUIRED_LEVELS,
  type SkillRequiredConnection,
} from "../../../domain/skills/skillRequirements";
import {
  decodeSkillWriteOutcome,
  SAVE_SKILL_TOOL,
  type SkillBotWriteRejection,
  type SkillWriteChange,
} from "../../../domain/skills/usage/skillWriteProtocol";
import {
  skillWriteApprovalIdOf,
  skillWriteSkillsInContextOf,
  skillWriteTaintSourcesOf,
  type SkillApprovalThread,
} from "./skillApprovalThread";

/** 新建时正文默认折叠成前几行（§8「新建显示全文，默认折叠前 20 行」）。 */
export const SKILL_WRITE_CARD_PREVIEW_LINES = 20;

/** 意图里的完整草稿（harness 套用后的，批准后写的就是它）。 */
export interface SkillWriteCardDraft {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly body: string;
  readonly references: readonly SkillReference[];
  readonly requiredConnections: readonly SkillRequiredConnection[];
}

export type SkillWriteCardTarget =
  | { readonly op: "create" }
  | { readonly op: "update"; readonly skillId: string; readonly baseVersion: number };

export type SkillWriteCardStatus =
  | { readonly kind: "pending" }
  | { readonly kind: "saved"; readonly change: SkillWriteChange }
  /** 执行时没写成（批准前 skill 被改过 → `skill_changed` 等）。 */
  | { readonly kind: "failed"; readonly error: SkillBotWriteRejection | null }
  | { readonly kind: "declined" }
  | { readonly kind: "expired" };

export interface SkillWriteCard {
  readonly approvalId: string;
  readonly toolCallId: string;
  readonly target: SkillWriteCardTarget;
  readonly draft: SkillWriteCardDraft;
  readonly changeNote: string;
  /** 所有者要求的（污染 Run / 24 h 已满才进卡）/ bot 自己提议的。 */
  readonly origin: "user_requested" | "bot_suggested";
  readonly reasonCodes: readonly string[];
  /** 写出的版本会带上的污染来源（本次写入的；修改时执行还会并入父版本的）。 */
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  readonly deadline: string | null;
  readonly status: SkillWriteCardStatus;
}

function decodeDraft(value: unknown): SkillWriteCardDraft | null {
  if (
    !isRecord(value) ||
    typeof value["name"] !== "string" ||
    typeof value["title"] !== "string" ||
    typeof value["description"] !== "string" ||
    typeof value["body"] !== "string" ||
    !Array.isArray(value["references"]) ||
    !Array.isArray(value["requiredConnections"])
  )
    return null;
  const references = (value["references"] as unknown[]).flatMap((ref) =>
    isRecord(ref) && typeof ref["path"] === "string" && typeof ref["content"] === "string"
      ? [{ path: ref["path"], content: ref["content"] }]
      : [],
  );
  const requiredConnections = (value["requiredConnections"] as unknown[]).flatMap(
    (item): SkillRequiredConnection[] =>
      isRecord(item) &&
      typeof item["connector"] === "string" &&
      isOneOf(SKILL_REQUIRED_LEVELS, item["level"])
        ? [{ connector: item["connector"], level: item["level"] }]
        : [],
  );
  return {
    name: value["name"],
    title: value["title"],
    description: value["description"],
    body: value["body"],
    references,
    requiredConnections,
  };
}

/** 存下的意图 → 卡上的目标 + 草稿；坏形状 → null（不出卡）。 */
function decodeIntent(intent: unknown): {
  readonly target: SkillWriteCardTarget;
  readonly draft: SkillWriteCardDraft;
  readonly changeNote: string;
  readonly origin: "user_requested" | "bot_suggested";
} | null {
  if (
    !isRecord(intent) ||
    typeof intent["changeNote"] !== "string" ||
    !isOneOf(["user_requested", "bot_suggested"] as const, intent["origin"])
  )
    return null;
  const draft = decodeDraft(intent["draft"]);
  if (draft === null) return null;
  const base = { draft, changeNote: intent["changeNote"], origin: intent["origin"] };
  if (intent["op"] === "create") return { ...base, target: { op: "create" } };
  if (
    intent["op"] === "update" &&
    typeof intent["skillId"] === "string" &&
    typeof intent["baseVersion"] === "number"
  ) {
    return {
      ...base,
      target: { op: "update", skillId: intent["skillId"], baseVersion: intent["baseVersion"] },
    };
  }
  return null;
}

function statusOf(receipt: { readonly status: string; readonly result: unknown } | undefined) {
  if (receipt === undefined) return { kind: "pending" } as const;
  switch (receipt.status) {
    case "denied":
      return { kind: "declined" } as const;
    case "expired":
      return { kind: "expired" } as const;
    default: {
      const outcome = decodeSkillWriteOutcome(receipt.result);
      if (receipt.status === "executed" && outcome?.ok === true) {
        return { kind: "saved", change: outcome.change } as const;
      }
      return { kind: "failed", error: outcome?.ok === false ? outcome.error : null } as const;
    }
  }
}

/**
 * 一条 bot 消息里的自写 skill 确认卡（按 tool 调用顺序）。`thread` = 核心的 `approvalIndexOf` 整条线程：状态取回执；同一张审批（同一意图被
 * 重复提议、服务端复用了那张）整条线程只在第一次出卡。当场写的（`saved` / `not_saved`）不出卡，出回执行（`skillWriteNotesOf`）。
 */
export function skillWriteCardsOf(
  message: UIMessage,
  thread: SkillApprovalThread,
): SkillWriteCard[] {
  const cards: SkillWriteCard[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || getToolName(part) !== SAVE_SKILL_TOOL) continue;
    if (part.state !== "output-available") continue;
    const output: unknown = part.output;
    if (!isRecord(output) || output["status"] !== "awaiting_approval") continue;
    const approvalId = skillWriteApprovalIdOf(part);
    if (approvalId === null) continue;
    if (thread.firstCall.get(approvalId) !== callKey(message.id, part.toolCallId)) continue;
    const intent = decodeIntent(output["intent"]);
    if (intent === null) continue;
    const reasonCodes = Array.isArray(output["reasonCodes"])
      ? (output["reasonCodes"] as unknown[]).filter(
          (code): code is string => typeof code === "string",
        )
      : [];
    cards.push({
      approvalId,
      toolCallId: part.toolCallId,
      ...intent,
      reasonCodes,
      taintSources: skillWriteTaintSourcesOf(output),
      skillsInContext: skillWriteSkillsInContextOf(output),
      deadline: typeof output["deadline"] === "string" ? output["deadline"] : null,
      status: statusOf(thread.receipts.get(approvalId)),
    });
  }
  return cards;
}

/** 库里这份 skill 此刻的状态（修改卡判「将被停用」；新建卡不需要）。 */
export interface SkillWriteCardCurrent {
  readonly enabled: boolean;
  readonly trust: SkillTrust;
  readonly catalogDescription: string | null;
  readonly taintSources: readonly TaintSource[];
}

/** 卡上的派生（§5.1 / §7.6 / §8）。 */
export interface SkillWriteCardView {
  /** 写出后的信任：本次写入带污染，或改的是不可信 skill（谱系）→ 不可信；批准不清除污染。 */
  readonly writtenTrust: SkillTrust;
  /** 将让已启用的可信 skill 变不可信且没有目录描述：批准后会被停用（除非卡上补目录描述）。 */
  readonly willDisable: boolean;
  /** 卡上给目录描述输入框：将被停用，或新建一份不可信的（不补则停用）。 */
  readonly offersCatalogDescription: boolean;
  /** 写出的版本是不可训练内容（污染来源含 `no_training` connector，含父版本谱系）：卡上明示对可能保留或训练数据的模型不可读。 */
  readonly noTraining: boolean;
}

/** `current` = 修改目标此刻的库状态（新建传 null；修改还没取到也传 null，按「将不会停用」保守显示，取到后重算）。 */
export function skillWriteCardView(
  card: Pick<SkillWriteCard, "target" | "taintSources">,
  current: SkillWriteCardCurrent | null,
): SkillWriteCardView {
  const inherited = card.target.op === "update" ? (current?.taintSources ?? []) : [];
  const writtenTrust: SkillTrust =
    card.taintSources.length > 0 || current?.trust === "untrusted" ? "untrusted" : "trusted";
  const willDisable =
    card.target.op === "update" &&
    current !== null &&
    current.enabled &&
    current.trust === "trusted" &&
    writtenTrust === "untrusted" &&
    current.catalogDescription === null;
  return {
    writtenTrust,
    willDisable,
    offersCatalogDescription:
      willDisable || (card.target.op === "create" && writtenTrust === "untrusted"),
    noTraining: taintHasNoTrainingContent([...card.taintSources, ...inherited]),
  };
}

/** 新建卡的正文预览：超过 {@link SKILL_WRITE_CARD_PREVIEW_LINES} 行时折叠，回前几行与被折叠的行数。 */
export function skillWriteBodyPreview(body: string): {
  readonly preview: string;
  readonly hiddenLines: number;
} {
  const lines = body.split("\n");
  if (lines.length <= SKILL_WRITE_CARD_PREVIEW_LINES) return { preview: body, hiddenLines: 0 };
  return {
    preview: lines.slice(0, SKILL_WRITE_CARD_PREVIEW_LINES).join("\n"),
    hiddenLines: lines.length - SKILL_WRITE_CARD_PREVIEW_LINES,
  };
}
