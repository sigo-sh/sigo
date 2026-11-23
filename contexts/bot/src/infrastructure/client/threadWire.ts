// 线程增量同步的线上形状解码（ADR-0229，SIGLA-1896）：`sigla_thread_*` 帧、`loadOlder` 结果、消息 metadata 上的 Run 摘要 /
// Routine 输入。纯函数、坏形状回 null——headless 的线程 store（SIGLA-1897）据此决定丢帧还是重连。
import type { UIMessage } from "ai";

import { RUN_STATUSES } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import type { RoutineRunPayload } from "../../domain/entities/run";
import {
  DESKTOP_COMMAND_INPUT_METADATA_KEY,
  MESSAGE_ENTRIES,
  MESSAGE_ENTRY_METADATA_KEY,
  MESSAGE_INPUT_METADATA_KEY,
  MESSAGE_INPUTS,
  ROUTINE_INPUT_METADATA_KEY,
  RUN_SUMMARY_METADATA_KEY,
  THREAD_DELTA_FRAME,
  THREAD_SYNC_FRAME,
  type DesktopCommandInputMetadata,
  type LoadOlderResult,
  type MessageEntry,
  type MessageInput,
  type RoutineInputMetadata,
  type RunSummaryMetadata,
  type ThreadDeltaFrame,
  type ThreadSyncFrame,
  type UsedSkillMetadata,
} from "../../domain/value-objects/threadSyncProtocol";

export type ThreadFrame = ThreadSyncFrame<UIMessage> | ThreadDeltaFrame<UIMessage>;

const MESSAGE_ROLES = ["system", "user", "assistant"] as const;
const SETTLED_RUN_STATUSES = RUN_STATUSES.filter(
  (status): status is RunSummaryMetadata["status"] => status !== "running",
);

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** 消息只核骨架（id / role / parts）：parts 内容归 `threadCardsOf` 等渲染侧解码。坏一条整帧当坏形状。 */
function decodeMessages(value: unknown): UIMessage[] | null {
  if (!Array.isArray(value)) return null;
  const messages: UIMessage[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item["id"] !== "string" ||
      !isOneOf(MESSAGE_ROLES, item["role"]) ||
      !Array.isArray(item["parts"])
    ) {
      return null;
    }
    messages.push(item as unknown as UIMessage);
  }
  return messages;
}

/** `sigla_thread_sync` / `sigla_thread_delta`；别的帧或坏形状 → null。 */
export function decodeThreadFrame(value: unknown): ThreadFrame | null {
  if (!isRecord(value) || !isCount(value["version"])) return null;
  const messages = decodeMessages(value["messages"]);
  if (messages === null) return null;
  const version = value["version"];
  if (value["type"] === THREAD_DELTA_FRAME) return { type: THREAD_DELTA_FRAME, messages, version };
  if (value["type"] !== THREAD_SYNC_FRAME) return null;
  const readBoundary = value["readBoundary"];
  if (!isNullableString(readBoundary)) return null;
  if (value["mode"] === "delta") {
    return { type: THREAD_SYNC_FRAME, mode: "delta", messages, version, readBoundary };
  }
  const hasOlder = value["hasOlder"];
  if (value["mode"] !== "reset" || typeof hasOlder !== "boolean") return null;
  return { type: THREAD_SYNC_FRAME, mode: "reset", messages, version, hasOlder, readBoundary };
}

/** `loadOlder` RPC 的结果；坏形状 → null。 */
export function decodeLoadOlderResult(value: unknown): LoadOlderResult<UIMessage> | null {
  if (!isRecord(value) || typeof value["hasOlder"] !== "boolean") return null;
  const messages = decodeMessages(value["messages"]);
  return messages === null ? null : { messages, hasOlder: value["hasOlder"] };
}

/** 末条 bot 消息上的 Run 摘要；没有 / 坏形状 → null。 */
export function runSummaryOf(metadata: unknown): RunSummaryMetadata | null {
  const run = isRecord(metadata) ? metadata[RUN_SUMMARY_METADATA_KEY] : undefined;
  if (
    !isRecord(run) ||
    typeof run["runId"] !== "string" ||
    !isOneOf(SETTLED_RUN_STATUSES, run["status"]) ||
    !isCount(run["durationMs"]) ||
    !isCount(run["inputTokens"]) ||
    !isCount(run["outputTokens"]) ||
    !isNullableString(run["costUsd"]) ||
    !isCount(run["toolCount"])
  ) {
    return null;
  }
  const untrustedDomains = decodeDomains(run["untrustedDomains"]);
  if (untrustedDomains === undefined) return null;
  const usedSkills = decodeUsedSkills(run["usedSkills"]);
  if (usedSkills === undefined) return null;
  return {
    runId: run["runId"],
    status: run["status"],
    durationMs: run["durationMs"],
    inputTokens: run["inputTokens"],
    outputTokens: run["outputTokens"],
    costUsd: run["costUsd"],
    toolCount: run["toolCount"],
    untrustedDomains,
    usedSkills,
  };
}

/** 摘要上的 `usedSkills`（SIGLA-2480）：缺键（之前的服务端）按空；坏形状 → undefined。 */
function decodeUsedSkills(value: unknown): readonly UsedSkillMetadata[] | undefined {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return undefined;
  const items: UsedSkillMetadata[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item["skillId"] !== "string" ||
      !isCount(item["version"]) ||
      typeof item["label"] !== "string"
    ) {
      return undefined;
    }
    items.push({ skillId: item["skillId"], version: item["version"], label: item["label"] });
  }
  return items;
}

/** 摘要上的 `untrustedDomains`：字符串数组或 null；缺键（SIGLA-1897 之前的服务端）按 null；坏形状 → undefined。 */
function decodeDomains(value: unknown): readonly string[] | null | undefined {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return undefined;
  return value;
}

/** 用户消息的入口（SIGLA-2467，ADR-0306 §1）：没有 / 不认识的值 → `app`（App 里发的）。 */
export function messageEntryOf(metadata: unknown): MessageEntry {
  const value = isRecord(metadata) ? metadata[MESSAGE_ENTRY_METADATA_KEY] : undefined;
  return isOneOf(MESSAGE_ENTRIES, value) ? value : "app";
}

/** 用户消息的输入方式（SIGLA-2474）：Telegram 语音转写进来的 = voice；没有 / 不认识 → text。 */
export function messageInputOf(metadata: unknown): MessageInput {
  const value = isRecord(metadata) ? metadata[MESSAGE_INPUT_METADATA_KEY] : undefined;
  return isOneOf(MESSAGE_INPUTS, value) ? value : "text";
}

/** 后台命令结束唤起的输入消息（SIGLA-2256）；没有 / 坏形状 → null。 */
export function desktopCommandInputOf(metadata: unknown): DesktopCommandInputMetadata | null {
  const value = isRecord(metadata) ? metadata[DESKTOP_COMMAND_INPUT_METADATA_KEY] : undefined;
  if (!isRecord(value)) return null;
  const { commandId, nodeId, summary, state } = value;
  const exitCode = value["exitCode"] ?? null;
  const killedReason = value["killedReason"] ?? null;
  if (typeof commandId !== "string" || typeof nodeId !== "string" || typeof summary !== "string")
    return null;
  if (state !== "exited" && state !== "killed") return null;
  if (exitCode !== null && !Number.isSafeInteger(exitCode)) return null;
  if (!isNullableString(killedReason)) return null;
  return { commandId, nodeId, summary, state, exitCode: exitCode as number | null, killedReason };
}

/**
 * 这条 user 消息是后台命令结束唤起的输入（不是用户本人发言）：有投影，或 Think 自带的 `{ source: "desktop_command" }`
 *（镜像里那条已清掉时的兜底）。两壳都按它判消息种类。
 */
export function isDesktopCommandInput(metadata: unknown): boolean {
  return (
    desktopCommandInputOf(metadata) !== null ||
    (isRecord(metadata) && metadata["source"] === "desktop_command")
  );
}

/**
 * Routine 输入消息上的来源与载荷（命中 / 来件，形状归 routines）；没有 / 坏形状 → null。这里只核结构（载荷是对象），内容由两壳用 routines 的
 * 解码器读（`decodeHits` / `decodeRunDelivery`）。
 */
export function routineInputOf(metadata: unknown): RoutineInputMetadata | null {
  const routine = isRecord(metadata) ? metadata[ROUTINE_INPUT_METADATA_KEY] : undefined;
  if (!isRecord(routine) || !isNullableString(routine["routineId"])) return null;
  const hits = decodeRoutinePayloads(routine["hits"]);
  const delivery = decodeRoutinePayload(routine["delivery"]);
  return hits === undefined || delivery === undefined
    ? null
    : { routineId: routine["routineId"], hits, delivery };
}

/** Routine 载荷列表：缺键 / null → null；不是对象数组 → undefined（坏形状）。 */
export function decodeRoutinePayloads(
  value: unknown,
): readonly RoutineRunPayload[] | null | undefined {
  if (value === undefined || value === null) return null;
  return Array.isArray(value) && value.every(isRecord) ? value : undefined;
}

/** 单个 Routine 载荷：缺键 / null → null；不是对象 → undefined（坏形状）。 */
function decodeRoutinePayload(value: unknown): RoutineRunPayload | null | undefined {
  if (value === undefined || value === null) return null;
  return isRecord(value) ? value : undefined;
}
