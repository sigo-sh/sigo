// Routine 提案确认卡与回执卡的读模型（SIGLA-1661 建 Routine / SIGLA-2018 改 Routine，SIG-234 从核心 `proposalModel` 迁来）：确认卡按 propose tool
// 即时输出里的**意图快照**渲染、状态取线程里该审批的回执；回执卡按回执渲染、跟在它挂的那条消息之后。不读模型的复述文字。建 Routine 的名字 /
// task / 触发器 / 模型槽全在 `routine`；改 Routine 的改前改后全文在 `update`。投影原语在 `@sigla/agent-tooling`，两壳把各 context 的卡按 tool
// 调用顺序合起来渲染。
import type { UIMessage } from "ai";

import {
  MODEL_SLOTS,
  proposalCallsOf,
  proposalReceiptsOf,
  type ApprovalThreadIndex,
  type ModelSlot,
  type ProposalCardBase,
  type ProposalRejectionOf,
  type ProposalStatus,
} from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  PROPOSE_ROUTINE_TOOL,
  PROPOSE_ROUTINE_UPDATE_TOOL,
  ROUTINE_UPDATE_REJECTIONS,
  type RoutineProposalResult,
  type RoutineUpdateRejection,
} from "../../domain/value-objects/routine/proposalProtocol";
import {
  ROUTINE_WRITE_ERRORS,
  sameTrigger,
} from "../../domain/value-objects/routine/routineProtocol";
import type { Trigger } from "../../domain/value-objects/routine/trigger";
import { decodeTrigger } from "../../infrastructure/wire/triggerWire";

/** `propose_routine` 的意图（按结构渲染）。 */
export interface ProposedRoutine {
  readonly name: string;
  /** 每次触发时 bot 要做的事（模型写的说明）。 */
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  /** 提案绑定的电脑（SIGLA-2264）：受理时按名字解析；没点名 → null。 */
  readonly desktopNodeId: string | null;
  /** 拍卡那一刻的电脑名（卡上「Can use your computer · <名字>」）；没绑定 → null。 */
  readonly desktopNodeName: string | null;
  /** 拍卡那一刻这台电脑是否已信任（决定卡上那句是否写「每一步都要你批」）。 */
  readonly desktopNodeTrusted: boolean;
}

/** `propose_routine_update` 的意图：建卡那一刻的改前快照 + 改后整份（卡上两份都全文展示）。 */
export interface ProposedRoutineUpdate {
  readonly routineId: string;
  /** 建卡时的名字（改 Routine 不改名）。 */
  readonly name: string;
  readonly before: ProposedRoutineRevision;
  readonly after: ProposedRoutineRevision;
  /** 哪项变了（卡只给变了的那项列改前改后）；至少一项为 true。 */
  readonly taskChanged: boolean;
  readonly triggerChanged: boolean;
  /** 触发器改成 / 改离 webhook 的连带后果（ADR-0305 §10，卡上逐条写明）；与 webhook 无关 → null。 */
  readonly webhookChange: RoutineWebhookChange | null;
}

/**
 * 改触发器涉及 webhook 时卡上要写的后果：
 * - `to_webhook`：地址需要另外生成；拍卡那一刻开着的自动下单会被清掉、绑着的电脑会解除（电脑已被移除时名字取不到 = null）；
 * - `from_webhook`：当前地址立即失效。
 */
export type RoutineWebhookChange =
  | {
      readonly kind: "to_webhook";
      readonly autoTradeCleared: boolean;
      readonly unboundComputer: { readonly name: string | null } | null;
    }
  | { readonly kind: "from_webhook" };

export interface ProposedRoutineRevision {
  readonly task: string;
  readonly trigger: Trigger;
}

export type RoutineRejection = Extract<RoutineProposalResult, { ok: false }>["error"];
// 建 Routine 时可能的拒绝 = 写入错误码去掉「Routine 不存在」（只在改 / 删时出现）
const ROUTINE_REJECTIONS = ROUTINE_WRITE_ERRORS.filter(
  (error): error is RoutineRejection => error !== "routine_not_found",
);

export interface RoutineProposalCard extends ProposalCardBase {
  readonly tool: "propose_routine";
  readonly routine: ProposedRoutine;
  /** 仅 `rejected`。 */
  readonly rejection?: RoutineRejection;
}

export interface RoutineUpdateProposalCard extends ProposalCardBase {
  readonly tool: "propose_routine_update";
  readonly update: ProposedRoutineUpdate;
  /** 仅 `rejected`。 */
  readonly rejection?: RoutineUpdateRejection;
}

/** Routine 的两种确认卡。 */
export type RoutineCard = RoutineProposalCard | RoutineUpdateProposalCard;

/** Routine 提案的回执卡：一张审批结算了（追加在结算那一刻的末条消息之后）。 */
export type RoutineReceiptCard =
  | {
      readonly approvalId: string;
      readonly tool: "propose_routine";
      readonly status: Exclude<ProposalStatus, "pending">;
      readonly routine: ProposedRoutine;
      readonly rejection?: RoutineRejection;
      /** 建成了 webhook Routine → 它的 id（回执带「去生成地址」按钮）；否则 null。 */
      readonly webhookAddressRoutineId: string | null;
    }
  | {
      readonly approvalId: string;
      readonly tool: "propose_routine_update";
      readonly status: Exclude<ProposalStatus, "pending">;
      readonly update: ProposedRoutineUpdate;
      readonly rejection?: RoutineUpdateRejection;
      /** 改成（或仍是）webhook 且已改好 → 该 Routine 的 id（回执带「去生成地址」按钮）；否则 null。 */
      readonly webhookAddressRoutineId: string | null;
    };

const ROUTINE_PROPOSE_TOOLS = [PROPOSE_ROUTINE_TOOL, PROPOSE_ROUTINE_UPDATE_TOOL] as const;
type RoutineProposeTool = (typeof ROUTINE_PROPOSE_TOOLS)[number];

/** 意图形状不对（名字 / task / 模型槽缺失、触发器解不出来）→ null：不出卡，不猜、不复述。 */
function routineOf(input: unknown): ProposedRoutine | null {
  if (
    !isRecord(input) ||
    typeof input["name"] !== "string" ||
    typeof input["task"] !== "string" ||
    !isOneOf(MODEL_SLOTS, input["modelSlot"])
  )
    return null;
  const trigger = decodeTrigger(input["trigger"]);
  if (trigger === null) return null;
  const desktopNodeId = input["desktopNodeId"];
  const desktopNodeName = input["desktopNodeName"];
  const bound = typeof desktopNodeId === "string" && typeof desktopNodeName === "string";
  return {
    name: input["name"],
    task: input["task"],
    trigger,
    modelSlot: input["modelSlot"],
    desktopNodeId: bound ? desktopNodeId : null,
    desktopNodeName: bound ? desktopNodeName : null,
    desktopNodeTrusted: bound && input["desktopNodeTrusted"] === true,
  };
}

function revisionOf(value: unknown): ProposedRoutineRevision | null {
  if (!isRecord(value) || typeof value["task"] !== "string" || value["task"] === "") return null;
  const trigger = decodeTrigger(value["trigger"]);
  return trigger === null ? null : { task: value["task"], trigger };
}

/** 改 Routine 的意图形状不对（缺 id / 名字、任一侧解不出来）→ null：不出卡。 */
function routineUpdateOf(input: unknown): ProposedRoutineUpdate | null {
  if (
    !isRecord(input) ||
    typeof input["routineId"] !== "string" ||
    typeof input["name"] !== "string" ||
    input["name"] === ""
  )
    return null;
  const before = revisionOf(input["before"]);
  const after = revisionOf(input["after"]);
  if (before === null || after === null) return null;
  const taskChanged = before.task !== after.task;
  const triggerChanged = !sameTrigger(before.trigger, after.trigger);
  return {
    routineId: input["routineId"],
    name: input["name"],
    before,
    after,
    taskChanged,
    // 服务端保证至少改了一项；坏数据都没变时按改了触发器展示，不至于出一张空卡
    triggerChanged: triggerChanged || !taskChanged,
    webhookChange: webhookChangeOf(before.trigger, after.trigger, input["effects"]),
  };
}

/** 意图里的 `effects` 是服务端拍卡时的快照；缺失 / 坏形状按「什么都不清」展示（服务端执行时同样按快照复核）。 */
function webhookChangeOf(
  before: Trigger,
  after: Trigger,
  effects: unknown,
): RoutineWebhookChange | null {
  if (before.type === "webhook" && after.type !== "webhook") return { kind: "from_webhook" };
  if (before.type === "webhook" || after.type !== "webhook") return null;
  const snapshot = isRecord(effects) ? effects : {};
  const computer = snapshot["unboundComputer"];
  return {
    kind: "to_webhook",
    autoTradeCleared: snapshot["autoTradeCleared"] === true,
    unboundComputer:
      isRecord(computer) && typeof computer["nodeId"] === "string"
        ? { name: typeof computer["name"] === "string" ? computer["name"] : null }
        : null,
  };
}

/** 该 tool 认得的拒绝原因码（建 Routine：写入错误码去掉不存在；改 Routine：另有不存在 / 已被改过）。 */
const routineRejectionOf: ProposalRejectionOf<RoutineRejection | RoutineUpdateRejection> = (
  tool,
  error,
) => {
  if (tool === PROPOSE_ROUTINE_UPDATE_TOOL) {
    return isOneOf(ROUTINE_UPDATE_REJECTIONS, error)
      ? { status: "rejected", rejection: error }
      : null;
  }
  return isOneOf(ROUTINE_REJECTIONS, error) ? { status: "rejected", rejection: error } : null;
};

/** 意图 + 状态 → 卡；意图坏形状 → null（不出卡）。拒绝原因码按 tool 收窄（不认得的不带）。 */
function cardOf(
  tool: RoutineProposeTool,
  intent: unknown,
  base: ProposalCardBase,
  rejection: RoutineRejection | RoutineUpdateRejection | undefined,
): RoutineCard | null {
  if (tool === PROPOSE_ROUTINE_TOOL) {
    const routine = routineOf(intent);
    if (routine === null) return null;
    const known = isOneOf(ROUTINE_REJECTIONS, rejection) ? { rejection } : {};
    return { ...base, tool, routine, ...known };
  }
  const update = routineUpdateOf(intent);
  if (update === null) return null;
  const known = isOneOf(ROUTINE_UPDATE_REJECTIONS, rejection) ? { rejection } : {};
  return { ...base, tool, update, ...known };
}

/**
 * 回执上「去生成地址」深链到的 Routine（ADR-0305 §10）：批准后已落库、触发器是 webhook 的那条；其余 → null。建 Routine 的 id 只在
 * 执行结果里（`RoutineProposalResult.routineId`）。
 */
function webhookAddressRoutineOf(card: RoutineCard, result: unknown): string | null {
  if (card.status !== "saved") return null;
  if (card.tool === PROPOSE_ROUTINE_TOOL) {
    return card.routine.trigger.type === "webhook" &&
      isRecord(result) &&
      typeof result["routineId"] === "string"
      ? result["routineId"]
      : null;
  }
  return card.update.after.trigger.type === "webhook" ? card.update.routineId : null;
}

/**
 * 一条 bot 消息里的 Routine 提案确认卡（按 tool 调用顺序）。`thread` = 整条线程的审批索引：状态取回执；同一张审批（同一意图被重复提议、
 * 服务端复用了那张）整条线程只在第一次出卡。
 */
export function routineProposalsOf(message: UIMessage, thread: ApprovalThreadIndex): RoutineCard[] {
  return proposalCallsOf(message, thread, ROUTINE_PROPOSE_TOOLS, routineRejectionOf).flatMap(
    (call) => {
      const card = cardOf(call.tool, call.intent, call.base, call.rejection);
      return card === null ? [] : [card];
    },
  );
}

/** 挂在这条消息之后的 Routine 提案回执卡（按结算先后）；坏意图跳过。 */
export function routineReceiptCardsOf(message: UIMessage): RoutineReceiptCard[] {
  return proposalReceiptsOf(message, ROUTINE_PROPOSE_TOOLS, routineRejectionOf).flatMap(
    (call): RoutineReceiptCard[] => {
      const card = cardOf(call.tool, call.intent, call.base, call.rejection);
      if (card === null) return [];
      const base = { approvalId: call.approvalId, status: call.status } as const;
      const webhookAddressRoutineId = webhookAddressRoutineOf(card, call.result);
      return card.tool === PROPOSE_ROUTINE_TOOL
        ? [
            {
              ...base,
              tool: card.tool,
              routine: card.routine,
              ...(card.rejection === undefined ? {} : { rejection: card.rejection }),
              webhookAddressRoutineId,
            },
          ]
        : [
            {
              ...base,
              tool: card.tool,
              update: card.update,
              ...(card.rejection === undefined ? {} : { rejection: card.rejection }),
              webhookAddressRoutineId,
            },
          ];
    },
  );
}
