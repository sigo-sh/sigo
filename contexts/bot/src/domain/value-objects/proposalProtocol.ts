// 核心 propose 类 tool（画像两个）的线上契约（SIGLA-1658 / SIGLA-2022；Routine 与连接授予的契约随各自能力在 routines / connectors，SIG-234）。零运行时依赖：本文件经 `.` 门进两壳，只放 tool 名与执行结果的
// 形状。zod 契约在 `proposeTools.ts`（`/server` 门）。
//
// 范式（SIGLA-1831 起）：propose 类是 `persistent_change` 写 tool——调用即建 `Approval`、立即回 `awaiting_approval`
// （`approvalProtocol.ts`）；用户批准后服务端执行已存的意图，下面的结果形状作为回执的 `result` 回到线程与模型。

import type { ApprovalExecutionFailure } from "./approvalProtocol";
import type { PROFILE_ENTRY_SOURCES } from "./enumValues";

/** 写画像的两个 tool（ADR-0242 §13，SIGLA-2022）：未污染的聊天 Run 里用户明说的当场写，其余进确认卡。 */
export const SAVE_PROFILE_ENTRY_TOOL = "save_profile_entry";
export const RETIRE_PROFILE_ENTRY_TOOL = "retire_profile_entry";
export const PROFILE_TOOL_NAMES = [SAVE_PROFILE_ENTRY_TOOL, RETIRE_PROFILE_ENTRY_TOOL] as const;
export type ProfileToolName = (typeof PROFILE_TOOL_NAMES)[number];

/** 模型自报的来源：用户在这一轮亲口说的 / 模型自己推断的（推断恒进确认卡）。 */
export const PROFILE_ENTRY_ORIGINS = ["user_stated", "inferred"] as const;
export type ProfileEntryOrigin = (typeof PROFILE_ENTRY_ORIGINS)[number];

/**
 * 一次画像写入改了什么。`revision` = 写完那一刻该条目的版本：撤销与「已被改过」（`Changed since`）按它判。
 * - `added`：新增 `entryId`；
 * - `replaced`：`entryId` 是新条目，`before` 是被它替换、已软失效的旧条目；
 * - `retired`：`entryId` 退役（软失效）了，`body` 是它的正文。
 */
export type ProfileEntryChange =
  | {
      readonly kind: "added";
      readonly entryId: string;
      readonly revision: number;
      readonly body: string;
    }
  | {
      readonly kind: "replaced";
      readonly entryId: string;
      readonly revision: number;
      readonly body: string;
      readonly before: { readonly entryId: string; readonly body: string };
    }
  | {
      readonly kind: "retired";
      readonly entryId: string;
      readonly revision: number;
      readonly body: string;
    };

/**
 * 画像写入被拒：
 * - `profile_full`：写完会超 50 条或 3.5K token（写满不淘汰）；
 * - `entry_changed`：要替换 / 退役的条目在提议之后被改过、删掉或已失效（不覆盖用户的改动）。
 */
export const PROFILE_WRITE_REJECTIONS = ["profile_full", "entry_changed"] as const;
export type ProfileWriteRejection = (typeof PROFILE_WRITE_REJECTIONS)[number];

/**
 * 画像写入的执行结果（模型、回执卡、记忆行同读这一份）：当场写完时在 tool 输出里，走确认卡时在回执里。撤销之后服务端把同一份
 * 结果补上 `undoneAt`（并重挂回执锚点，让模型在历史里看到撤销）。
 */
export type ProfileWriteOutcome =
  | {
      readonly ok: true;
      readonly change: ProfileEntryChange;
      /** 用户撤销的时刻；没撤销 → null。 */
      readonly undoneAt: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: ProfileWriteRejection;
      readonly message: string;
    };

/**
 * 画像 tool 当场执行完的即时输出（未污染的聊天 Run + 用户亲口说的）：`saved` 已写进画像（`result.ok`），`not_saved` 被拒（写满 /
 * 条目已被改过）。同样挂着一张审批（`approvalId`），撤销按它找。进确认卡的走 `awaiting_approval`（`approvalProtocol.ts`）。
 */
export interface ProfileAutoWriteOutput {
  readonly status: "saved" | "not_saved";
  readonly approvalId: string;
  readonly intent: unknown;
  /** 画像写入结果；执行意外出错时是 `ApprovalExecutionFailure`（`{ ok: false, error: "internal" }`）。 */
  readonly result: ProfileWriteOutcome | ApprovalExecutionFailure;
  readonly message: string;
}

/** 画像条目的线上视图（`GET /profile` 等）：只出在效条目。 */
export interface ProfileEntryView {
  readonly entryId: string;
  readonly body: string;
  /** `user` 自己写或改过的 · `bot_confirmed` 确认卡批准的 · `bot_auto` bot 按用户原话自动写的。 */
  readonly source: (typeof PROFILE_ENTRY_SOURCES)[number];
  /** 来源 bot；bot 已删 / 用户自己写的 → null。 */
  readonly sourceBotId: string | null;
  /** 来源 bot 的当前名字（壳直接显示，不必再拉 bot 列表）；bot 已删 / 用户自己写的 → null。 */
  readonly sourceBotName: string | null;
  /** bot 写的：写它的 Run 与那一轮用户的消息（「跳回原话」）；用户写的 → null。 */
  readonly sourceRunId: string | null;
  readonly sourceMessageId: string | null;
  /** 每次改写 +1；记忆行据此判「已被改过」。 */
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `GET /profile`：在效条目（按 `updated_at` 先后）+ 已用 %（条数与 token 两个上限里占得较多的那个，0–100）。 */
export interface ProfileSnapshot {
  readonly entries: readonly ProfileEntryView[];
  readonly usedPercent: number;
}

/**
 * 画像写入的失败码（HTTP `{ error }` 用大写）：写满（条数或 token）/ 条目不存在；撤销另有：审批不存在或不是画像写入 /
 * 条目在那之后被改过 / 已经撤销过。
 */
export const PROFILE_WRITE_ERRORS = [
  "profile_full",
  "entry_not_found",
  "approval_not_found",
  "entry_changed",
  "already_undone",
] as const;
export type ProfileWriteError = (typeof PROFILE_WRITE_ERRORS)[number];
