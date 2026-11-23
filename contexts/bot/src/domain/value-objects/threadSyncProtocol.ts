import type { RunStatus } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import type { RoutineRunPayload } from "../entities/run";

// 线程增量同步的线上契约（ADR-0229 §2–§4，SIGLA-1896；spike 见 docs/spikes/bot-thread-sync/FINDINGS.md）。
// apps/bot 与三壳同读一份：升级 URL 参数、两种服务端帧、`loadOlder` RPC、消息 metadata 上的 Run 摘要。
//
// 零运行时依赖：本文件经 `.` 门进两壳，只放类型、字面量常量与纯函数。

/** 升级 URL 上的增量游标：`<lastMessageId>:<version>`（{@link formatThreadCursor}）。没有本地副本时不带。 */
export const THREAD_SINCE_PARAM = "since";

/** 连上那一帧（替换 connect 快照）。 */
export const THREAD_SYNC_FRAME = "sigla_thread_sync";
/** 其余增量帧（替换 placed / finish / 拒收 / 审批广播等快照）。 */
export const THREAD_DELTA_FRAME = "sigla_thread_delta";

/** reset 推最近多少条、`loadOlder` 一页上限、delta 最多多少条（超了退回 reset）。 */
export const THREAD_PAGE_SIZE = 50;

/** WS RPC 方法名（客户端 `agent.call(LOAD_OLDER_METHOD, [beforeId, limit])`）。 */
export const LOAD_OLDER_METHOD = "loadOlder";
/** `loadOlder` 失败码：`cursor_not_found` = beforeId 不在线程里（客户端走 reset）；`invalid_args` / `unknown_method`。 */
export const LOAD_OLDER_ERRORS = ["cursor_not_found", "invalid_args", "unknown_method"] as const;
export type LoadOlderError = (typeof LOAD_OLDER_ERRORS)[number];

/** WS RPC 方法名：表情回应（SIG-250，ADR-0365 §8）。`agent.call(REACT_METHOD, [messageId, emoji])`，切换（加 / 取消）。 */
export const REACT_METHOD = "react";
/**
 * `react` 失败码：`message_not_found` = 这条消息不在本 bot 线程里；`invalid_args` = 入参形状 / 表情长度不合规；
 * `reaction_limit` = 这条消息已有至多 20 种表情；`unknown_method` / `internal` 同 `loadOlder`。
 */
export const REACT_ERRORS = [
  "message_not_found",
  "invalid_args",
  "reaction_limit",
  "unknown_method",
  "internal",
] as const;
export type ReactError = (typeof REACT_ERRORS)[number];

/**
 * WS RPC 方法名：编辑一条自己的消息（SIG-256，ADR-0365 §8）。`agent.call(EDIT_METHOD, [messageId, text])`。
 * 服务端校验归属 / 时限 / 墓碑，成功后 bump 版本并推增量帧（所有连着的设备同步）。
 */
export const EDIT_METHOD = "edit";
/**
 * `edit` 失败码：`message_not_found` = 不在本 bot 线程里；`invalid_args` = 入参形状 / 正文长度不合规；
 * `not_own_message` = 不是所有者自己发的（bot 产出 / Routine 派活 / 后台命令）；`edit_window_closed` = 超过编辑时限；
 * `already_removed` = 已撤回的墓碑；`unknown_method` / `internal` 同 `loadOlder`。
 */
export const EDIT_ERRORS = [
  "message_not_found",
  "invalid_args",
  "not_own_message",
  "edit_window_closed",
  "already_removed",
  "unknown_method",
  "internal",
] as const;
export type EditError = (typeof EDIT_ERRORS)[number];

/** WS RPC 方法名：撤回一条自己的消息。`agent.call(REMOVE_METHOD, [messageId])`；撤回后墓碑不可再编辑 / 再撤回。 */
export const REMOVE_METHOD = "remove";
/**
 * `remove` 失败码：`message_not_found` / `invalid_args` / `not_own_message` / `already_removed` /
 * `unknown_method` / `internal`。
 */
export const REMOVE_ERRORS = [
  "message_not_found",
  "invalid_args",
  "not_own_message",
  "already_removed",
  "unknown_method",
  "internal",
] as const;
export type RemoveError = (typeof REMOVE_ERRORS)[number];

/** 增量游标：客户端本地副本的末条消息 id + 它收到的线程版本号。 */
export interface ThreadCursor {
  readonly lastMessageId: string;
  readonly version: number;
}

/**
 * 增量帧语义：`messages` 按线程顺序，客户端按 id 替换、新 id 追加到末尾（活动路径线性，不会插到中间）。撤回不删行，
 * 重发的同一条带墓碑 metadata（`removed: "author"`），客户端按同一个 id 替换。`version` = 服务端发出这一帧时的线程版本号，
 * 客户端下次连接带回。
 */
export type ThreadSyncFrame<M = unknown> =
  | {
      readonly type: typeof THREAD_SYNC_FRAME;
      readonly mode: "delta";
      readonly messages: readonly M[];
      readonly version: number;
      /** [[未读分界]]：服务端在这次连接 markRead 之前的 `last_read_at`；从未打开过 = null。 */
      readonly readBoundary: string | null;
    }
  | {
      readonly type: typeof THREAD_SYNC_FRAME;
      /** 游标不可用：客户端丢弃本地副本，以这最近 {@link THREAD_PAGE_SIZE} 条为准。 */
      readonly mode: "reset";
      readonly messages: readonly M[];
      readonly version: number;
      readonly hasOlder: boolean;
      readonly readBoundary: string | null;
    };

export interface ThreadDeltaFrame<M = unknown> {
  readonly type: typeof THREAD_DELTA_FRAME;
  readonly messages: readonly M[];
  readonly version: number;
}

/** `loadOlder` 的结果：`beforeId` 之前（不含）的至多 `limit` 条，按线程正序。 */
export interface LoadOlderResult<M = unknown> {
  readonly messages: readonly M[];
  readonly hasOlder: boolean;
}

/** 末条 bot 消息上的 Run 摘要（读出时从 `runs` 表投影，不写进 Think 行）。 */
export const RUN_SUMMARY_METADATA_KEY = "run";
/** Routine 输入消息上的来源与命中条件。 */
export const ROUTINE_INPUT_METADATA_KEY = "routine";
/**
 * 消息进线程的时刻（ISO，服务端时钟；SIGLA-1897）：Think 的 UIMessage 不带时间，读出时从 `thread_versions.created_at` 投影。
 * 客户端拿它与 [[未读分界]]（同一服务端时钟的 `last_read_at`）比较定位分界线。迁移前就在的消息没有。
 */
export const MESSAGE_CREATED_AT_METADATA_KEY = "createdAt";

/**
 * 用户消息的入口（ADR-0306 §1 / §5，SIGLA-2467）：从外部 [[Channel]] 进线程的用户消息挂 `metadata.entry`（读出时从所有者 DO 的
 * `channel_turns` 投影，客户端写进来的同名键先剥掉）；没有 = App 里发的。Run 来源仍是 `user`。
 */
export const MESSAGE_ENTRY_METADATA_KEY = "entry";
export const MESSAGE_ENTRIES = ["app", "telegram"] as const;
export type MessageEntry = (typeof MESSAGE_ENTRIES)[number];

/**
 * 用户消息的输入方式（ADR-0306 §10，SIGLA-2474）：所有者的 Telegram 语音转写成文字进线程的那条挂 `metadata.input = "voice"`（同 `entry`，
 * 读出时从 `channel_turns` 投影、客户端写进来的同名键先剥掉）；没有 = 打字。
 */
export const MESSAGE_INPUT_METADATA_KEY = "input";
export const MESSAGE_INPUTS = ["text", "voice"] as const;
export type MessageInput = (typeof MESSAGE_INPUTS)[number];

/** 从外部 Channel 进来的一条用户消息：入口与输入方式（服务端记录，投影进 metadata）。 */
export interface ChannelMessageEntry {
  readonly entry: Exclude<MessageEntry, "app">;
  readonly input: MessageInput;
}

export interface RunSummaryMetadata {
  readonly runId: string;
  /** 只有已收尾的 Run 才投影：没有 running。 */
  readonly status: Exclude<RunStatus, "running">;
  readonly durationMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** 十进制字符串（同 `RunView.costEstimateUsd`，金融算术铁律）；null = 估不出价。 */
  readonly costUsd: string | null;
  readonly toolCount: number;
  /**
   * 确认卡「本次回答读过网页内容」（SIGLA-1659）：写下这条消息的用户来源 Run 里有 `readUntrusted` 的 → 它们读过的来源域名
   *（去重、按调用顺序，可能为空）；没有 → null。随消息同帧到达，不再另拉 `GET /runs`（SIGLA-1897）。
   */
  readonly untrustedDomains: readonly string[] | null;
  /**
   * 回复末尾「Used skills」行（ADR-0307 §5.2 / §11，SIGLA-2480）：本 Run 已加载的 skill 版本（按首次加载保序），显示名 = 那个版本的标题、
   * 没有退回 name；版本已不存在（skill 被硬删）的不出现。Run 收尾时定稿。
   */
  readonly usedSkills: readonly UsedSkillMetadata[];
}

export interface UsedSkillMetadata {
  readonly skillId: string;
  readonly version: number;
  readonly label: string;
}

/**
 * 后台命令结束唤起的输入消息（`desktop_command` 来源 Run 的 `first_message_id`，SIGLA-2256）：线程里按非用户来源展示
 *（「你的电脑上的命令结束了」），壳按 `commandId` 再从 DO 镜像取实时状态。
 */
export const DESKTOP_COMMAND_INPUT_METADATA_KEY = "desktopCommand";

export interface DesktopCommandInputMetadata {
  readonly commandId: string;
  readonly nodeId: string;
  readonly summary: string;
  readonly state: "exited" | "killed";
  readonly exitCode: number | null;
  readonly killedReason: string | null;
}

export interface RoutineInputMetadata {
  /** Routine 删除后置 null（Run 保留）。 */
  readonly routineId: string | null;
  /** 条件命中（仅条件 Routine，形状归 routines：两壳用 `@sigla/routines` 的 `decodeHits` 读）；定时 Routine = null。 */
  readonly hits: readonly RoutineRunPayload[] | null;
  /**
   * 唤起这次 Run 的外部来件（仅 webhook Routine，ADR-0305 §5）：线程渲染成「来件卡」，永不渲染成用户发言。正文不随 metadata 走
   *（只在给模型的输入里、包成 untrusted）。其余 Routine = null；缺键（旧服务端）按 null。
   */
  readonly delivery: RoutineRunPayload | null;
}

export function formatThreadCursor(cursor: ThreadCursor): string {
  return `${cursor.lastMessageId}:${String(cursor.version)}`;
}

/** 坏形状（缺 id / 版本不是非负整数）→ null，按「没有本地副本」处理。消息 id 自身可含 `:`，按最后一个切。 */
export function parseThreadCursor(raw: string | null): ThreadCursor | null {
  if (raw === null) return null;
  const at = raw.lastIndexOf(":");
  if (at <= 0) return null;
  const digits = raw.slice(at + 1);
  if (!/^(0|[1-9]\d{0,14})$/.test(digits)) return null;
  return { lastMessageId: raw.slice(0, at), version: Number.parseInt(digits, 10) };
}

/** 消息进线程的时刻（`metadata.createdAt`，服务端时钟）；没有 / 坏形状 → null（按已读处理）。 */
export function messageCreatedAtOf(metadata: unknown): string | null {
  const at = isRecord(metadata) ? metadata[MESSAGE_CREATED_AT_METADATA_KEY] : undefined;
  return typeof at === "string" && at !== "" ? at : null;
}
