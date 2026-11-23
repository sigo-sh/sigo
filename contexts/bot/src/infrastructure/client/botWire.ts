// bot / 运行详情 / 触发器的线上形状解码（SIGLA-1656 起在 chat/botApi，SIGLA-1660 上提到 bot/：线程与 Routine 详情共用；
// SIGLA-1661 起触发器解码也在这里：Routine 视图与线程确认卡共用）。
// 纯函数、坏形状回 null——抛什么错由各端点模块定。
import { MODEL_SLOTS, RUN_FAILURE_REASONS, RUN_SOURCES, RUN_STATUSES } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { BOT_TEMPLATES } from "../../domain/templates/botTemplates";
import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SHAPES,
  DEFAULT_BOT_AVATAR,
  type BotAvatar,
} from "../../domain/value-objects/botAvatar";
import type { BotView, RunView } from "../../domain/value-objects/chatProtocol";
import { TEMPLATE_KEYS } from "../../domain/value-objects/enumValues";
import { decodeRoutinePayloads } from "./threadWire";

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function decodeAvatar(value: unknown): BotAvatar | null {
  return isRecord(value) &&
    isOneOf(BOT_AVATAR_SHAPES, value["shape"]) &&
    isOneOf(BOT_AVATAR_COLORS, value["color"])
    ? { shape: value["shape"], color: value["color"] }
    : null;
}

/** 旧版 Worker 不带 `avatar`（两端分开发版）：模板 bot 用模板预设，自建 bot 用库里的缺省值（同 schema v4 回填）。 */
function legacyAvatarOf(templateKey: BotView["templateKey"]): BotAvatar {
  return (
    BOT_TEMPLATES.find((template) => template.key === templateKey)?.avatar ?? DEFAULT_BOT_AVATAR
  );
}

/** bot 摘要；坏形状 → null（各端点模块换成自己的错误）。 */
export function decodeBotView(value: unknown): BotView | null {
  if (
    isRecord(value) &&
    typeof value["botId"] === "string" &&
    typeof value["name"] === "string" &&
    typeof value["instructions"] === "string" &&
    (value["templateKey"] === null || isOneOf(TEMPLATE_KEYS, value["templateKey"])) &&
    typeof value["createdAt"] === "string" &&
    typeof value["updatedAt"] === "string"
  ) {
    const avatar =
      value["avatar"] === undefined
        ? legacyAvatarOf(value["templateKey"])
        : decodeAvatar(value["avatar"]);
    if (avatar === null) return null;
    // 旧版 Worker 不带 `notificationsMuted`（SIGLA-1679 前）：同库里的缺省值，不静音。
    const notificationsMuted = value["notificationsMuted"] ?? false;
    if (typeof notificationsMuted !== "boolean") return null;
    // 旧版 Worker 不带线程摘要（SIGLA-1674 前）：同存量 bot 迁移后的值，无预览、已读。
    const lastMessageAt = value["lastMessageAt"] ?? null;
    const lastMessagePreview = value["lastMessagePreview"] ?? null;
    const unread = value["unread"] ?? false;
    if (!isNullableString(lastMessageAt) || !isNullableString(lastMessagePreview)) return null;
    if (typeof unread !== "boolean") return null;
    return {
      botId: value["botId"],
      name: value["name"],
      instructions: value["instructions"],
      avatar,
      templateKey: value["templateKey"],
      notificationsMuted,
      lastMessageAt,
      lastMessagePreview,
      unread,
      createdAt: value["createdAt"],
      updatedAt: value["updatedAt"],
    };
  }
  return null;
}

function isNullableStringList(value: unknown): value is readonly string[] | null {
  return (
    value === null || (Array.isArray(value) && value.every((item) => typeof item === "string"))
  );
}

/** 运行详情里的 tool 列表：坏一条整条 Run 当坏形状（同 decodeRun 的「不静默丢」口径）。 */
function decodeToolCalls(value: unknown): RunView["toolCalls"] | null {
  if (!Array.isArray(value)) return null;
  const calls: RunView["toolCalls"][number][] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !isCount(item["seq"]) ||
      typeof item["tool"] !== "string" ||
      typeof item["ok"] !== "boolean" ||
      !isNullableString(item["errorCode"]) ||
      !isCount(item["durationMs"]) ||
      // SIGLA-1659 新增字段：旧版 Worker 不带（两端分开发版）→ 当 null，不当坏形状
      !(item["sourceUrls"] === undefined || isNullableStringList(item["sourceUrls"]))
    ) {
      return null;
    }
    calls.push({
      seq: item["seq"],
      tool: item["tool"],
      ok: item["ok"],
      errorCode: item["errorCode"],
      durationMs: item["durationMs"],
      sourceUrls: item["sourceUrls"] ?? null,
    });
  }
  return calls;
}

/** 一条运行详情；坏形状 → null。 */
export function decodeRunView(value: unknown): RunView | null {
  const toolCalls = isRecord(value) ? decodeToolCalls(value["toolCalls"]) : null;
  const hits = isRecord(value) ? decodeRoutinePayloads(value["hits"]) : undefined;
  if (
    isRecord(value) &&
    typeof value["runId"] === "string" &&
    isOneOf(RUN_SOURCES, value["source"]) &&
    isNullableString(value["routineId"]) &&
    isOneOf(RUN_STATUSES, value["status"]) &&
    (value["failureReason"] === null || isOneOf(RUN_FAILURE_REASONS, value["failureReason"])) &&
    typeof value["startedAt"] === "string" &&
    isNullableString(value["finishedAt"]) &&
    isOneOf(MODEL_SLOTS, value["modelSlot"]) &&
    // 托管 Run 不下发模型（SIGLA-1950，ADR-0239 §3）→ null
    isNullableString(value["provider"]) &&
    isNullableString(value["modelId"]) &&
    isCount(value["inputTokens"]) &&
    isCount(value["outputTokens"]) &&
    isCount(value["cachedTokens"]) &&
    isNullableString(value["costEstimateUsd"]) &&
    isNullableString(value["planAllowanceUsd"]) &&
    isCount(value["toolCallCount"]) &&
    // SIGLA-1659 新增字段：旧版 Worker 不带 → 缺省 0 / false；带了就得是对的类型
    (value["searchCount"] === undefined || isCount(value["searchCount"])) &&
    (value["readUntrusted"] === undefined || typeof value["readUntrusted"] === "boolean") &&
    toolCalls !== null &&
    hits !== undefined &&
    isNullableString(value["firstMessageId"]) &&
    isNullableString(value["lastMessageId"])
  ) {
    return {
      runId: value["runId"],
      source: value["source"],
      routineId: value["routineId"],
      status: value["status"],
      failureReason: value["failureReason"],
      startedAt: value["startedAt"],
      finishedAt: value["finishedAt"],
      modelSlot: value["modelSlot"],
      provider: value["provider"],
      modelId: value["modelId"],
      inputTokens: value["inputTokens"],
      outputTokens: value["outputTokens"],
      cachedTokens: value["cachedTokens"],
      costEstimateUsd: value["costEstimateUsd"],
      planAllowanceUsd: value["planAllowanceUsd"],
      toolCallCount: value["toolCallCount"],
      searchCount: value["searchCount"] ?? 0,
      readUntrusted: value["readUntrusted"] ?? false,
      toolCalls,
      hits,
      firstMessageId: value["firstMessageId"],
      lastMessageId: value["lastMessageId"],
    };
  }
  return null;
}
